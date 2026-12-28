// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { and, asc, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../db/client.js";
import { mediaItemMarkers, mediaItems, profileChapterFavorites, studios } from "../db/schema.js";
import { readChapterMarkers } from "../library/sceneReading.js";
import { actionFor } from "../library/actionStart.js";
import { itemReachable, viewerProfile } from "../library/visibility.js";
import {
  fetchTpdbMarkers,
  getTpdbKey,
  searchTpdbScenes,
  type TpdbMarker,
} from "../metadata/tpdb.js";

const MAX_TITLE_LENGTH = 100;
/** Far past any real scene; a ceiling so a bad source cannot flood the seek bar. */
const MAX_MARKERS_PER_ITEM = 200;

const columns = {
  id: mediaItemMarkers.id,
  mediaItemId: mediaItemMarkers.mediaItemId,
  title: mediaItemMarkers.title,
  startSeconds: mediaItemMarkers.startSeconds,
  endSeconds: mediaItemMarkers.endSeconds,
};

/**
 * Markers fitted to the video: past-the-end ones dropped, ends clamped, and
 * an end at or before its start treated as no end at all.
 */
export function fitMarkers(markers: TpdbMarker[], durationSeconds: number | null): TpdbMarker[] {
  return markers
    .filter((m) => durationSeconds == null || m.startSeconds < durationSeconds)
    .map((m) => {
      let end = m.endSeconds;
      if (end != null && durationSeconds != null) end = Math.min(end, durationSeconds);
      if (end != null && end <= m.startSeconds) end = null;
      return { title: m.title.slice(0, MAX_TITLE_LENGTH), startSeconds: m.startSeconds, endSeconds: end };
    })
    .slice(0, MAX_MARKERS_PER_ITEM);
}

/** Videos being looked up right now, so two opens at once ask only once. */
const inFlight = new Map<number, Promise<void>>();

/**
 * Looks a video up on ThePornDB once and stores what it finds.
 *
 * Only a sure match is taken — one scene from the video's studio (or its
 * network) released the same day — and the video is marked checked whether
 * or not one was found, so it is never asked about again. A failed request (offline, an
 * outage) leaves it unchecked for the next open.
 */
async function lookUpOnce(itemId: number, apiKey: string): Promise<void> {
  await lookUpChapters(itemId, apiKey, { force: false });
}

export type ChapterLookup =
  /** A sure match was found; how many chapters it has (0 is a match without any). */
  | { status: "found"; count: number }
  /** No sure match: the chapters the video already had are kept. */
  | { status: "no-match" }
  /** No studio or release date to match by. */
  | { status: "missing-details" }
  /** ThePornDB couldn't be reached or answered with an error. */
  | { status: "failed" }
  | { status: "skipped" };

/**
 * The lookup itself. `force` is a sync asking again with the studio and date
 * it just confirmed: it runs even when the video was checked before, and a
 * miss then keeps whatever chapters the video already has.
 */
export async function lookUpChapters(
  itemId: number,
  apiKey: string,
  { force }: { force: boolean },
): Promise<ChapterLookup> {
  const [item] = await db
    .select({
      title: mediaItems.title,
      date: mediaItems.releaseDate,
      durationSeconds: mediaItems.durationSeconds,
      checkedAt: mediaItems.tpdbCheckedAt,
      studio: studios.name,
    })
    .from(mediaItems)
    .leftJoin(studios, eq(studios.id, mediaItems.studioId))
    .where(eq(mediaItems.id, itemId));
  if (!item || (item.checkedAt && !force)) return { status: "skipped" };
  // Without a studio and a release date there is no sure match to find, and
  // it is left unchecked so a later StashDB sync that fills them in counts.
  if (!item.studio || !item.date) return { status: "missing-details" };

  let sceneId: string | null;
  let markers: TpdbMarker[] = [];
  try {
    sceneId = (await searchTpdbScenes(apiKey, item)).confidentId;
    if (sceneId) markers = fitMarkers(await fetchTpdbMarkers(apiKey, sceneId), item.durationSeconds);
  } catch {
    return { status: "failed" };
  }

  await db.transaction(async (tx) => {
    if (sceneId || !force) {
      await tx.delete(mediaItemMarkers).where(eq(mediaItemMarkers.mediaItemId, itemId));
      if (markers.length > 0) {
        await tx.insert(mediaItemMarkers).values(markers.map((m) => ({ ...m, mediaItemId: itemId })));
      }
    }
    await tx
      .update(mediaItems)
      .set({ ...(sceneId || !force ? { tpdbSceneId: sceneId } : {}), tpdbCheckedAt: new Date() })
      .where(eq(mediaItems.id, itemId));
  });
  return sceneId ? { status: "found", count: markers.length } : { status: "no-match" };
}

/**
 * The named positions in a video, drawn along the seek bar. Fetched from
 * ThePornDB the first time the video is opened, when TPDB_API_KEY is set.
 */
export async function markerRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Params: { id: string } }>("/api/media-items/:id/markers", async (request, reply) => {
    const id = Number(request.params.id);
    // 404 like the item's detail, so the decoy cannot read markers by id.
    if (!(await itemReachable(request, id))) {
      reply.code(404);
      return { error: "Not found" };
    }

    const apiKey = getTpdbKey();
    if (apiKey) {
      let lookup = inFlight.get(id);
      if (!lookup) {
        lookup = lookUpOnce(id, apiKey).finally(() => inFlight.delete(id));
        inFlight.set(id, lookup);
      }
      await lookup;
    }

    const profile = viewerProfile(request);
    const markers = await db
      .select({
        ...columns,
        // This profile's favourite, matched by where the chapter starts.
        // Spelled out with the table name: a bare column inside the subquery
        // would bind to the favourites table's own column of that name.
        isFavorite: sql<boolean>`exists (select 1 from profile_chapter_favorites f where f.profile_id = ${profile} and f.media_item_id = "media_item_markers"."media_item_id" and f.start_seconds = "media_item_markers"."start_seconds")`.mapWith(Boolean),
      })
      .from(mediaItemMarkers)
      .where(eq(mediaItemMarkers.mediaItemId, id))
      .orderBy(asc(mediaItemMarkers.startSeconds), asc(mediaItemMarkers.id))
      .limit(MAX_MARKERS_PER_ITEM);
    // Where the action starts (library/actionStart.ts), for Skip to the action.
    const action = await actionFor(id, markers);
    // ThePornDB's chapters when it has them; otherwise the ones read from
    // the picture (library/sceneReading.ts), if the video has been read.
    if (markers.length > 0) return { markers, source: "tpdb", action };
    const read = await readChapterMarkers(id, profile);
    return { markers: read, source: read.length > 0 ? "read" : null, action };
  });

  // Sets where the action starts by hand, for every profile, or clears it
  // (null) so the guess comes back. The owner's, like the rest of a video's
  // details (auth/ownerRoutes.ts).
  app.put<{ Params: { id: string }; Body: { seconds?: unknown } | undefined }>(
    "/api/media-items/:id/action-start",
    async (request, reply) => {
      const id = Number(request.params.id);
      if (!(await itemReachable(request, id))) {
        reply.code(404);
        return { error: "Not found" };
      }
      const seconds = request.body?.seconds;
      const [item] = await db
        .select({ duration: mediaItems.durationSeconds })
        .from(mediaItems)
        .where(eq(mediaItems.id, id));
      const valid =
        seconds === null ||
        (typeof seconds === "number" &&
          Number.isFinite(seconds) &&
          seconds >= 0 &&
          (item?.duration == null || seconds < item.duration));
      if (!valid) {
        reply.code(400);
        return { error: "seconds must be a time within the video, or null" };
      }
      const manual = seconds === null ? null : Math.round(seconds);
      await db.update(mediaItems).set({ actionStartManual: manual }).where(eq(mediaItems.id, id));
      const markers = await db
        .select({ title: mediaItemMarkers.title, startSeconds: mediaItemMarkers.startSeconds })
        .from(mediaItemMarkers)
        .where(eq(mediaItemMarkers.mediaItemId, id));
      return { action: await actionFor(id, markers) };
    },
  );

  // Favourites a chapter for this profile, or takes it back. Named by the
  // chapter's start, which is what survives a re-sync replacing the markers.
  app.put<{ Params: { id: string }; Body: { startSeconds?: unknown; favorite?: unknown } | undefined }>(
    "/api/media-items/:id/chapters/favorite",
    async (request, reply) => {
      const id = Number(request.params.id);
      if (!(await itemReachable(request, id))) {
        reply.code(404);
        return { error: "Not found" };
      }
      const { startSeconds, favorite } = request.body ?? {};
      if (typeof favorite !== "boolean" || typeof startSeconds !== "number" || !Number.isInteger(startSeconds)) {
        reply.code(400);
        return { error: "startSeconds must be a whole number and favorite true or false" };
      }
      const [marker] = await db
        .select({ title: mediaItemMarkers.title })
        .from(mediaItemMarkers)
        .where(and(eq(mediaItemMarkers.mediaItemId, id), eq(mediaItemMarkers.startSeconds, startSeconds)));
      const profile = viewerProfile(request);
      // No ThePornDB chapter there: perhaps one read from the picture.
      const chapter = marker ?? (await readChapterMarkers(id, profile)).find((c) => c.startSeconds === startSeconds);
      if (favorite) {
        if (!chapter) {
          reply.code(404);
          return { error: "No chapter starts there" };
        }
        await db
          .insert(profileChapterFavorites)
          .values({ profileId: profile, mediaItemId: id, startSeconds, title: chapter.title })
          .onConflictDoNothing();
      } else {
        await db
          .delete(profileChapterFavorites)
          .where(
            and(
              eq(profileChapterFavorites.profileId, profile),
              eq(profileChapterFavorites.mediaItemId, id),
              eq(profileChapterFavorites.startSeconds, startSeconds),
            ),
          );
      }
      return { favorite };
    },
  );
}
