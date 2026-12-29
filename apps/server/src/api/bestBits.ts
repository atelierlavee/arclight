// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../db/client.js";
import { fireMarks, mediaItemMarkers, mediaItems, playbackHeatmap, profileChapterFavorites } from "../db/schema.js";
import { profileId } from "../auth/profileContext.js";
import { visibleItems } from "../library/visibility.js";
import { cutsByVideo, touchesCut, uncutPart } from "../library/cuts.js";
import { itemRating } from "../library/profileState.js";

/**
 * Best bits: the parts of videos worth watching again, as clips for the
 * best-bits player.
 *
 * Three kinds, in this order:
 * - the profile's favourite chapters, from where each starts to where the
 *   next one does (or the chapter's own end);
 * - for videos with fire marks and no favourite chapter, the stretch where
 *   the marks crowd closest — the fire button is the most direct "this one"
 *   there is, so it outranks anything inferred from replays;
 * - for 4–5-star videos with neither, the stretch replayed most, from the
 *   "most watched" heatmap. A heart on a video is five stars, so this takes
 *   in every favourite too.
 *
 * A part the profile cut (api/cuts.ts) is never one: marks and replays inside
 * it don't count, and a clip running into it is kept to its longest piece.
 *
 * Only visible videos count, like everywhere else. Which videos the page is
 * about (a studio, a performer) is the page's to narrow down: it already has
 * that list.
 */

export type Clip = {
  itemId: number;
  /** The video's own title and picture, for the play queue. */
  title: string;
  thumbnailFile: string | null;
  durationSeconds: number | null;
  startSeconds: number;
  endSeconds: number;
  source: "chapter" | "fire" | "replayed";
  label: string | null;
};

/** Same as the player's heatmap: the video split into this many buckets. */
const HEATMAP_BUCKETS = 50;
/** A replayed stretch has to have been replayed at least this often to count. */
const MIN_PEAK = 2;
const REPLAYED_SECONDS = 45;
const MIN_CLIP = 15;
const MAX_CLIP = 180;
/** Plenty for a long session, and a cap on the work behind one request. */
const MAX_ITEMS = 200;

/** The best `length`-second stretch of a heatmap, or null when nothing stands out. */
export function replayedWindow(buckets: number[], duration: number, length = REPLAYED_SECONDS): [number, number] | null {
  if (!(duration > 0) || buckets.length === 0 || Math.max(...buckets) < MIN_PEAK) return null;
  const bucketSeconds = duration / buckets.length;
  const width = Math.max(1, Math.round(length / bucketSeconds));
  let best = -1;
  let bestStart = 0;
  for (let i = 0; i + width <= buckets.length; i++) {
    let sum = 0;
    for (let j = i; j < i + width; j++) sum += buckets[j];
    if (sum > best) {
      best = sum;
      bestStart = i;
    }
  }
  const start = Math.floor(bestStart * bucketSeconds);
  return [start, Math.min(duration, start + length)];
}

/** How long a fire clip runs, and how far it starts before the marks. */
const FIRE_SECONDS = 45;
const FIRE_LEAD_IN = 8;

/**
 * The `length`-second stretch holding the most fire marks, started a little
 * before the first of them so the moment has room to build. Null with no marks.
 */
export function fireWindow(positions: number[], duration: number | null, length = FIRE_SECONDS): [number, number] | null {
  if (positions.length === 0) return null;
  const sorted = [...positions].sort((a, b) => a - b);
  let best = 0;
  let bestStart = sorted[0];
  let j = 0;
  for (let i = 0; i < sorted.length; i++) {
    while (j < sorted.length && sorted[j] < sorted[i] + length) j++;
    if (j - i > best) {
      best = j - i;
      bestStart = sorted[i];
    }
  }
  const start = Math.max(0, bestStart - FIRE_LEAD_IN);
  const end = duration ? Math.min(duration, start + length) : start + length;
  return end - start >= MIN_CLIP ? [start, end] : [Math.max(0, end - MIN_CLIP), end];
}

/** Every best bit for a profile, in the order the comment above gives. Moments draws on these too. */
export async function collectBestBits(profile: number): Promise<Clip[]> {
  const clips: Clip[] = [];
  const cuts = await cutsByVideo(profile);
  const cutsOf = (id: number) => cuts.get(id) ?? [];

  // Favourite chapters, each running to the next chapter's start.
  const favourites = await db
    .select({
      itemId: profileChapterFavorites.mediaItemId,
      startSeconds: profileChapterFavorites.startSeconds,
      title: profileChapterFavorites.title,
      itemTitle: mediaItems.title,
      thumbnailFile: mediaItems.thumbnailFile,
      duration: mediaItems.durationSeconds,
    })
    .from(profileChapterFavorites)
    .innerJoin(mediaItems, eq(mediaItems.id, profileChapterFavorites.mediaItemId))
    .where(and(eq(profileChapterFavorites.profileId, profile), visibleItems(profile)))
    .orderBy(desc(profileChapterFavorites.createdAt))
    .limit(MAX_ITEMS);

  const withFavourite = [...new Set(favourites.map((f) => f.itemId))];
  const markers = withFavourite.length
    ? await db
        .select({
          itemId: mediaItemMarkers.mediaItemId,
          startSeconds: mediaItemMarkers.startSeconds,
          endSeconds: mediaItemMarkers.endSeconds,
        })
        .from(mediaItemMarkers)
        .where(inArray(mediaItemMarkers.mediaItemId, withFavourite))
        .orderBy(asc(mediaItemMarkers.startSeconds))
    : [];
  for (const f of favourites) {
    const own = markers.filter((m) => m.itemId === f.itemId);
    const here = own.find((m) => m.startSeconds === f.startSeconds);
    const next = own.find((m) => m.startSeconds > f.startSeconds);
    let end = here?.endSeconds ?? next?.startSeconds ?? f.startSeconds + 90;
    if (f.duration) end = Math.min(end, f.duration);
    end = Math.min(end, f.startSeconds + MAX_CLIP);
    if (end - f.startSeconds < MIN_CLIP) end = f.startSeconds + MIN_CLIP;
    clips.push({
      itemId: f.itemId,
      title: f.itemTitle,
      thumbnailFile: f.thumbnailFile,
      durationSeconds: f.duration,
      startSeconds: f.startSeconds,
      endSeconds: end,
      source: "chapter",
      label: f.title,
    });
  }

  // Where the fire marks crowd closest, for videos without a favourite chapter.
  const fired = await db
    .select({
      itemId: fireMarks.mediaItemId,
      positionSeconds: fireMarks.positionSeconds,
      title: mediaItems.title,
      thumbnailFile: mediaItems.thumbnailFile,
      duration: mediaItems.durationSeconds,
    })
    .from(fireMarks)
    .innerJoin(mediaItems, eq(mediaItems.id, fireMarks.mediaItemId))
    .where(
      and(
        eq(fireMarks.profileId, profile),
        visibleItems(profile),
        withFavourite.length ? sql`${fireMarks.mediaItemId} not in (${sql.join(withFavourite.map((id) => sql`${id}`), sql`, `)})` : undefined,
      ),
    )
    .limit(MAX_ITEMS * 20);
  const byItem = new Map<number, typeof fired>();
  for (const row of fired) (byItem.get(row.itemId) ?? byItem.set(row.itemId, []).get(row.itemId)!).push(row);
  // Most-marked videos first, so a capped session leads with the hottest.
  const firedItems = [...byItem.values()].sort((a, b) => b.length - a.length).slice(0, MAX_ITEMS);
  for (const rows of firedItems) {
    const first = rows[0];
    const window = fireWindow(
      rows.map((r) => r.positionSeconds).filter((at) => !touchesCut(at, at + 1, cutsOf(first.itemId))),
      first.duration,
    );
    if (!window) continue;
    clips.push({
      itemId: first.itemId,
      title: first.title,
      thumbnailFile: first.thumbnailFile,
      durationSeconds: first.duration,
      startSeconds: window[0],
      endSeconds: window[1],
      source: "fire",
      label: rows.length === 1 ? "Marked hot once" : `Marked hot ${rows.length} times`,
    });
  }
  const covered = [...withFavourite, ...firedItems.map((rows) => rows[0].itemId)];

  // The most replayed stretch of loved videos with neither.
  const loved = await db
    .select({ id: mediaItems.id, duration: mediaItems.durationSeconds, title: mediaItems.title, thumbnailFile: mediaItems.thumbnailFile })
    .from(mediaItems)
    .where(
      and(
        visibleItems(profile),
        sql`coalesce(${itemRating(profile, mediaItems.id)}, 0) >= 4`,
        covered.length ? sql`${mediaItems.id} not in (${sql.join(covered.map((id) => sql`${id}`), sql`, `)})` : undefined,
      ),
    )
    .limit(MAX_ITEMS);
  const lovedIds = loved.map((row) => row.id);
  const heat = lovedIds.length
    ? await db
        .select({ itemId: playbackHeatmap.mediaItemId, bucket: playbackHeatmap.bucket, count: playbackHeatmap.count })
        .from(playbackHeatmap)
        .where(and(eq(playbackHeatmap.profileId, profile), inArray(playbackHeatmap.mediaItemId, lovedIds)))
    : [];
  for (const row of loved) {
    if (!row.duration) continue;
    const buckets = new Array(HEATMAP_BUCKETS).fill(0);
    for (const h of heat) if (h.itemId === row.id && h.bucket >= 0 && h.bucket < HEATMAP_BUCKETS) buckets[h.bucket] = h.count;
    const bucketSeconds = row.duration / HEATMAP_BUCKETS;
    buckets.forEach((_, i) => {
      const middle = (i + 0.5) * bucketSeconds;
      if (touchesCut(middle, middle, cutsOf(row.id))) buckets[i] = 0;
    });
    const window = replayedWindow(buckets, row.duration);
    if (window) {
      clips.push({
        itemId: row.id,
        title: row.title,
        thumbnailFile: row.thumbnailFile,
        durationSeconds: row.duration,
        startSeconds: window[0],
        endSeconds: window[1],
        source: "replayed",
        label: null,
      });
    }
  }

  return clips.flatMap((clip) => {
    const own = cutsOf(clip.itemId);
    if (!touchesCut(clip.startSeconds, clip.endSeconds, own)) return [clip];
    const part = uncutPart(clip.startSeconds, clip.endSeconds, own);
    if (!part || part[1] - part[0] < MIN_CLIP) return [];
    return [{ ...clip, startSeconds: Math.ceil(part[0]), endSeconds: Math.floor(part[1]) }];
  });
}

export async function bestBitsRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/best-bits", async (request) => ({ clips: await collectBestBits(profileId(request)) }));
}
