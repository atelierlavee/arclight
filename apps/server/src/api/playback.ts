// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { and, eq, gt, isNotNull, isNull, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { serialized } from "../auth/serialize.js";
import { db } from "../db/client.js";
import { mediaItems, playbackHeatmap, playbackStates, profileItemState, watchLog } from "../db/schema.js";
import { logActivity } from "../activity/log.js";
import { decoyGate, itemReachable } from "../library/visibility.js";
import { predictedHeatFor } from "../library/sceneReading.js";
import { profileId } from "../auth/profileContext.js";
import { PG_INT_MAX, parseId } from "./mediaItemQueries.js";

const HEATMAP_BUCKETS = 50;

/**
 * How far through a video counts as having watched it. Only the player's
 * "ended" event used to mark one finished, and that needs the very last
 * frame: closing during the credits or skipping the final seconds left a
 * video you'd seen unwatched for good.
 */
const FINISHED_FRACTION = 0.9;

/** 754 → "12:34", 3754 → "1:02:34". */
function clock(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = String(seconds % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

/**
 * How much of a progress report counts as watching.
 *
 * The player reports its position every few seconds. The distance moved
 * since the last report is time watched — but only when it's no more than
 * the time that actually passed, give or take, so a seek forward isn't
 * counted as having watched what it skipped. Going backwards counts nothing,
 * and so does a report arriving long after the last (a tab left open).
 */
export function secondsWatched(
  previous: { positionSeconds: number; updatedAt: Date } | undefined,
  positionSeconds: number,
  now: Date,
): number {
  if (!previous) return 0;
  const moved = positionSeconds - previous.positionSeconds;
  const elapsed = (now.getTime() - previous.updatedAt.getTime()) / 1000;
  if (moved <= 0 || elapsed <= 0 || elapsed > 120) return 0;
  // Slack for playback running at 2× and for reports arriving a little late.
  if (moved > elapsed * 2 + 3) return 0;
  return Math.round(moved);
}

export async function playbackRoutes(app: FastifyInstance): Promise<void> {
  app.put<{ Params: { id: string }; Body: { positionSeconds: number } }>(
    "/api/media-items/:id/playback",
    async (request, reply) => {
      const mediaItemId = parseId(request.params.id);
      if (mediaItemId === null) {
        reply.code(404);
        return { error: "Not found" };
      }
      const body = request.body as { positionSeconds?: unknown; started?: unknown } | undefined;
      const rawPosition = body?.positionSeconds;
      const started = body?.started === true;

      if (
        typeof rawPosition !== "number" ||
        !Number.isFinite(rawPosition) ||
        rawPosition < 0 ||
        rawPosition > PG_INT_MAX
      ) {
        reply.code(400);
        return { error: "positionSeconds must be a non-negative number" };
      }
      // The column is an integer, and Postgres rejects "12.5" for one rather
      // than rounding it. The player already floors; this covers anyone else.
      const positionSeconds = Math.round(rawPosition);

      // Checked up front: otherwise the upsert below trips the foreign key
      // and an unknown id comes back as a 500. Every id is "not found" for
      // the decoy too. The duration is wanted for the heatmap anyway.
      const [item] = await db
        .select({ durationSeconds: mediaItems.durationSeconds, title: mediaItems.title })
        .from(mediaItems)
        .where(and(eq(mediaItems.id, mediaItemId), decoyGate(request)));
      if (!item) {
        reply.code(404);
        return { error: "Not found" };
      }

      // Private viewing: accepted, so the player carries on as normal, but
      // nothing about it is kept.
      if (request.user?.privateViewing) return { ok: true };

      const profile = profileId(request);
      const now = new Date();
      // Read-then-upsert, so two reports for the same item (two tabs, a
      // retry) must not interleave: both would read the same previous
      // position, double-count the watch log, and let an older position
      // overwrite a newer one.
      await serialized(`playback:${profile}:${mediaItemId}`, async () => {
        const [previous] = await db
          .select({
            positionSeconds: playbackStates.positionSeconds,
            updatedAt: playbackStates.updatedAt,
            completedAt: playbackStates.completedAt,
          })
          .from(playbackStates)
          .where(and(eq(playbackStates.mediaItemId, mediaItemId), eq(playbackStates.profileId, profile)));

        await db
          .insert(playbackStates)
          // updatedAt written explicitly: left to the column's default it would
          // be the database's clock, while elapsed time below is measured
          // against this process's, and any skew between the two made the
          // first report after a gap look like it came from the past.
          .values({ profileId: profile, mediaItemId, positionSeconds, updatedAt: now })
          .onConflictDoUpdate({
            target: [playbackStates.profileId, playbackStates.mediaItemId],
            set: { positionSeconds, updatedAt: now },
          });

        // Crossing the finish line marks it watched, once: a completed row
        // stays completed while you rewatch it, the same as the explicit
        // endpoint. The position is kept, so the heartbeats still running
        // keep counting watch time.
        const finishing =
          !previous?.completedAt &&
          !!item.durationSeconds &&
          positionSeconds >= item.durationSeconds * FINISHED_FRACTION;
        if (finishing) {
          const [row] = await db
            .update(playbackStates)
            .set({ completedAt: now, playCount: sql`${playbackStates.playCount} + 1` })
            .where(and(eq(playbackStates.mediaItemId, mediaItemId), eq(playbackStates.profileId, profile)))
            .returning({ playCount: playbackStates.playCount });
          await db
            .update(profileItemState)
            .set({ watchLaterAt: null })
            .where(
              and(
                eq(profileItemState.profileId, profile),
                eq(profileItemState.mediaItemId, mediaItemId),
                isNotNull(profileItemState.watchLaterAt),
              ),
            );
          if (request.profile?.isOwner) await logActivity(
            "watch",
            `Watched "${item.title}"`,
            { playCount: row?.playCount ?? 1 },
            mediaItemId,
          );
        }

        // The player marks the first report of each play, and the log gets
        // one "Played" for it, not one per heartbeat. "Watched" comes once,
        // above, when it crosses the finish line.
        if (started && request.profile?.isOwner) {
          await logActivity(
            "watch",
            positionSeconds >= 5
              ? `Played "${item.title}": from ${clock(positionSeconds)}`
              : `Played "${item.title}"`,
            { positionSeconds },
            mediaItemId,
          );
        }

        const watched = secondsWatched(previous, positionSeconds, now);
        if (watched > 0) {
          const hour = new Date(now);
          hour.setUTCMinutes(0, 0, 0);
          try {
            await db
              .insert(watchLog)
              .values({ profileId: profile, mediaItemId, hour, seconds: watched })
              .onConflictDoUpdate({
                target: [watchLog.profileId, watchLog.mediaItemId, watchLog.hour],
                set: { seconds: sql`${watchLog.seconds} + ${watched}` },
              });
          } catch (error) {
            request.log.warn({ error }, "watch log: could not record");
          }

          try {
            if (item.durationSeconds && item.durationSeconds > 0) {
              const bucket = Math.min(
                HEATMAP_BUCKETS - 1,
                Math.floor((positionSeconds / item.durationSeconds) * HEATMAP_BUCKETS),
              );
              await db
                .insert(playbackHeatmap)
                .values({ profileId: profile, mediaItemId, bucket })
                .onConflictDoUpdate({
                  target: [playbackHeatmap.profileId, playbackHeatmap.mediaItemId, playbackHeatmap.bucket],
                  set: { count: sql`${playbackHeatmap.count} + 1` },
                });
            }
          } catch (error) {
            request.log.warn({ error }, "heatmap: could not record");
          }
        }

      });

      return { ok: true };
    }
  );

  app.get<{ Params: { id: string } }>(
    "/api/media-items/:id/heatmap",
    async (request, reply) => {
      const mediaItemId = parseId(request.params.id);
      if (mediaItemId === null) {
        reply.code(404);
        return { error: "Not found" };
      }
      // 404 like the item's detail, so the decoy cannot read a heatmap by id.
      if (!(await itemReachable(request, mediaItemId))) {
        reply.code(404);
        return { error: "Not found" };
      }
      const rows = await db
        .select({ bucket: playbackHeatmap.bucket, count: playbackHeatmap.count })
        .from(playbackHeatmap)
        // This profile's viewing only, like the rest of its history.
        .where(and(eq(playbackHeatmap.mediaItemId, mediaItemId), eq(playbackHeatmap.profileId, profileId(request))))
        .orderBy(playbackHeatmap.bucket);

      const buckets = new Array(HEATMAP_BUCKETS).fill(0);
      for (const row of rows) {
        if (row.bucket >= 0 && row.bucket < HEATMAP_BUCKETS) {
          buckets[row.bucket] = row.count;
        }
      }
      // No real replays yet: a guess from the picture and sound
      // (library/sceneReading.ts), drawn faintly until replays take over.
      const predicted = Math.max(...buckets) > 1 ? null : await predictedHeatFor(mediaItemId, profileId(request));
      return { buckets, predicted };
    },
  );

  /**
   * Empties Continue Watching.
   *
   * Resets the resume position rather than deleting the playback row: that
   * row also carries `playCount` and `completedAt`, which are a record of
   * what you actually watched. Clearing where you got to in a few unfinished
   * videos should not quietly erase that you finished thirty others.
   *
   * Scoped to unfinished videos for the same reason — a completed one isn't
   * in the row anyway, and its position is already 0.
   */
  app.delete("/api/continue-watching", async (request) => {
    const cleared = await db
      .update(playbackStates)
      .set({ positionSeconds: 0, updatedAt: new Date() })
      .where(
        and(
          eq(playbackStates.profileId, profileId(request)),
          gt(playbackStates.positionSeconds, 0),
          isNull(playbackStates.completedAt),
        ),
      )
      .returning({ id: playbackStates.id });

    if (cleared.length > 0 && request.profile?.isOwner) await logActivity(
      "watch",
      "Cleared continue watching",
      { cleared: cleared.length },
    );
    return { cleared: cleared.length };
  });

  /**
   * Marks a video finished, or puts it back in the unwatched pile.
   *
   * Separate from the position endpoint on purpose: that one fires every few
   * seconds during playback, and folding a play-count increment into it would
   * count one viewing dozens of times.
   */
  app.put<{ Params: { id: string }; Body: { watched: boolean } }>(
    "/api/media-items/:id/watched",
    async (request, reply) => {
      const mediaItemId = parseId(request.params.id);
      if (mediaItemId === null) {
        reply.code(404);
        return { error: "Not found" };
      }
      const watched = (request.body as { watched?: unknown } | undefined)?.watched;

      if (typeof watched !== "boolean") {
        reply.code(400);
        return { error: "watched must be a boolean" };
      }

      const [item] = await db
        .select({ title: mediaItems.title })
        .from(mediaItems)
        .where(and(eq(mediaItems.id, mediaItemId), decoyGate(request)));
      if (!item) {
        reply.code(404);
        return { error: "Not found" };
      }

      const profile = profileId(request);
      if (!watched) {
        // Un-marking leaves the play count alone — it's a record of what
        // actually happened, not a toggle.
        await db
          .update(playbackStates)
          .set({ completedAt: null, positionSeconds: 0, updatedAt: new Date() })
          .where(and(eq(playbackStates.mediaItemId, mediaItemId), eq(playbackStates.profileId, profile)));
        if (request.profile?.isOwner) await logActivity(
          "watch",
          `Marked "${item.title}" unwatched`,
          { watched: false },
          mediaItemId,
        );
        return { ok: true, watched: false };
      }

      // Already finished — say by playback crossing the finish line before
      // the video's end fired this — means nothing new to log.
      const [before] = await db
        .select({ completedAt: playbackStates.completedAt })
        .from(playbackStates)
        .where(and(eq(playbackStates.mediaItemId, mediaItemId), eq(playbackStates.profileId, profile)));
      const alreadyWatched = !!before?.completedAt;

      const now = new Date();
      // Position resets to 0 so reopening starts from the top rather than
      // offering to resume from the final seconds.
      const [row] = await db
        .insert(playbackStates)
        .values({ profileId: profile, mediaItemId, positionSeconds: 0, completedAt: now, playCount: 1 })
        .onConflictDoUpdate({
          target: [playbackStates.profileId, playbackStates.mediaItemId],
          set: {
            positionSeconds: 0,
            completedAt: now,
            // Watching something twice counts twice; re-marking something
            // already flagged watched doesn't.
            playCount: sql`case when ${playbackStates.completedAt} is null
              then ${playbackStates.playCount} + 1
              else ${playbackStates.playCount} end`,
            updatedAt: now,
          },
        })
        .returning({ playCount: playbackStates.playCount });

      // Finished means done with: it comes off Watch Later by itself.
      await db
        .update(profileItemState)
        .set({ watchLaterAt: null })
        .where(
          and(
            eq(profileItemState.profileId, profile),
            eq(profileItemState.mediaItemId, mediaItemId),
            isNotNull(profileItemState.watchLaterAt),
          ),
        );

      // The owner's viewing only: the log is library-wide and read by the
      // owner, and another profile's history is its own.
      if (request.profile?.isOwner && !alreadyWatched) await logActivity(
        "watch",
        `Watched "${item.title}"`,
        { playCount: row?.playCount ?? 1 },
        mediaItemId,
      );

      return { ok: true, watched: true, playCount: row?.playCount ?? 1 };
    }
  );
}
