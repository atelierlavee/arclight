// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../db/client.js";
import { mediaItemMarkers, mediaItems, playbackHeatmap, profileChapterFavorites } from "../db/schema.js";
import { profileId } from "../auth/profileContext.js";
import { visibleItems } from "../library/visibility.js";
import { itemFavoriteFilter, itemRating } from "../library/profileState.js";

/**
 * Best bits: the parts of videos worth watching again, as clips for the
 * lean-back player.
 *
 * Two kinds, in this order:
 * - the profile's favourite chapters, from where each starts to where the
 *   next one does (or the chapter's own end);
 * - for favourite or 4–5-star videos with no favourite chapter, the stretch
 *   replayed most, from the "most watched" heatmap.
 *
 * Vault items are left out like everywhere else. Which videos the page is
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
  source: "chapter" | "replayed";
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

export async function bestBitsRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/best-bits", async (request) => {
    const profile = profileId(request);
    const clips: Clip[] = [];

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

    // The most replayed stretch of loved videos without a favourite chapter.
    const loved = await db
      .select({ id: mediaItems.id, duration: mediaItems.durationSeconds, title: mediaItems.title, thumbnailFile: mediaItems.thumbnailFile })
      .from(mediaItems)
      .where(
        and(
          visibleItems(profile),
          sql`(${itemFavoriteFilter(profile, mediaItems.id)} or coalesce(${itemRating(profile, mediaItems.id)}, 0) >= 4)`,
          withFavourite.length ? sql`${mediaItems.id} not in (${sql.join(withFavourite.map((id) => sql`${id}`), sql`, `)})` : undefined,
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

    return { clips };
  });
}
