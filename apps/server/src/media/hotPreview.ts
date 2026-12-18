// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import { readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import pLimit from "p-limit";
import { db } from "../db/client.js";
import { fireMarks, mediaItems, playbackHeatmap, profileChapterFavorites } from "../db/schema.js";
import { PREVIEWS_DIR } from "./cache.js";
import { encodePreviewMontage, previewSegmentOffsets, SEGMENT_COUNT, SEGMENT_SECONDS } from "./preview.js";

/**
 * Hotter previews: the hover montage cut from the moments a profile has
 * shown are the good ones — its fire marks, its favourite chapters, the
 * stretches it replays — instead of evenly across the file.
 *
 * The first segment stays the ordinary montage's first, because the poster
 * is that frame and the UI fades the clip in over it: anything else would
 * jump the moment you hover. The rest are the hot moments, in the order they
 * happen. Too little heat (fewer than MIN_MOMENTS) and the ordinary montage
 * is served as before.
 *
 * Each cut is named after its offsets, so it is never stale: new marks make
 * a new name, built in the background on the next hover, while the old cut
 * (or the ordinary one) is served until it's ready. Two profiles with the
 * same moments share a file. They live beside the ordinary previews, so
 * clearing that cache clears them too.
 */

/** Same as the player's heatmap and Best bits. */
const HEATMAP_BUCKETS = 50;
/** A heatmap bucket replayed fewer times than this isn't a moment. */
const MIN_REPLAYS = 2;
/** Fewer hot moments than this and the ordinary montage is better. */
const MIN_MOMENTS = 2;
/** Moments closer than this are the same moment. */
const MIN_GAP_SECONDS = 8;
/** How far before a mark a segment starts, so the moment is caught arriving. */
const LEAD_IN_SECONDS = 0.75;
/** A cut is served once it is this old (see hotPreviewPath). */
const SETTLE_MS = 30_000;
/** Older cuts of the same video kept beside the newest, for other profiles. */
const KEEP_OLDER = 2;

export type HeatSignals = {
  /** Fire mark positions, seconds. */
  fire: number[];
  /** Favourite chapter starts, seconds. */
  chapters: number[];
  /** Replay counts per bucket, HEATMAP_BUCKETS long or empty. */
  heatmap: number[];
};

/**
 * The hottest moments, in seconds, best first and at least MIN_GAP_SECONDS
 * apart. A fire mark scores three, more for each other mark near it; a
 * favourite chapter three, a little way in; a replayed stretch its count.
 */
export function hotMoments(signals: HeatSignals, duration: number, limit = SEGMENT_COUNT - 1): number[] {
  if (!(duration > 0)) return [];
  const candidates: { at: number; score: number }[] = [];
  for (const at of signals.fire) {
    const near = signals.fire.filter((other) => Math.abs(other - at) <= 10).length;
    candidates.push({ at, score: 3 * near });
  }
  for (const start of signals.chapters) candidates.push({ at: start + 5, score: 3 });
  const bucketSeconds = duration / HEATMAP_BUCKETS;
  signals.heatmap.forEach((count, bucket) => {
    if (count >= MIN_REPLAYS) candidates.push({ at: (bucket + 0.5) * bucketSeconds, score: count });
  });

  const picked: number[] = [];
  for (const candidate of candidates.sort((a, b) => b.score - a.score || a.at - b.at)) {
    if (candidate.at < 0 || candidate.at >= duration) continue;
    if (picked.some((at) => Math.abs(at - candidate.at) < MIN_GAP_SECONDS)) continue;
    picked.push(candidate.at);
    if (picked.length === limit) break;
  }
  return picked;
}

/**
 * The montage's segment starts: the ordinary first (the poster frame), then
 * the hot moments in order. Null when there's too little heat to beat the
 * ordinary montage.
 */
export function hotOffsets(signals: HeatSignals, duration: number | null): number[] | null {
  if (!duration || duration < SEGMENT_SECONDS * 4) return null;
  const first = previewSegmentOffsets(duration)[0];
  const starts = hotMoments(signals, duration)
    .map((at) => Math.min(Math.max(0, at - LEAD_IN_SECONDS), duration - SEGMENT_SECONDS))
    // A moment inside the opening segment is already shown by it.
    .filter((start) => Math.abs(start - first) >= SEGMENT_SECONDS)
    .sort((a, b) => a - b)
    .map((start) => Number(start.toFixed(2)));
  return starts.length >= MIN_MOMENTS ? [first, ...starts] : null;
}

function signature(offsets: number[]): string {
  return createHash("sha1").update(offsets.join(",")).digest("hex").slice(0, 10);
}

function prefixFor(mediaItemId: number, contentHash: string | null): string {
  return `${mediaItemId}-${contentHash ?? "nohash"}.hot-`;
}

export function hotPreviewPathFor(mediaItemId: number, contentHash: string | null, offsets: number[]): string {
  return path.join(PREVIEWS_DIR, `${prefixFor(mediaItemId, contentHash)}${signature(offsets)}.mp4`);
}

async function signalsFor(profileId: number, mediaItemId: number): Promise<{ signals: HeatSignals; duration: number | null }> {
  const [[item], fire, chapters, heat] = await Promise.all([
    db.select({ duration: mediaItems.durationSeconds }).from(mediaItems).where(eq(mediaItems.id, mediaItemId)),
    db
      .select({ at: fireMarks.positionSeconds })
      .from(fireMarks)
      .where(and(eq(fireMarks.profileId, profileId), eq(fireMarks.mediaItemId, mediaItemId))),
    db
      .select({ at: profileChapterFavorites.startSeconds })
      .from(profileChapterFavorites)
      .where(and(eq(profileChapterFavorites.profileId, profileId), eq(profileChapterFavorites.mediaItemId, mediaItemId))),
    db
      .select({ bucket: playbackHeatmap.bucket, count: playbackHeatmap.count })
      .from(playbackHeatmap)
      .where(and(eq(playbackHeatmap.profileId, profileId), eq(playbackHeatmap.mediaItemId, mediaItemId))),
  ]);
  const heatmap: number[] = heat.length ? new Array(HEATMAP_BUCKETS).fill(0) : [];
  for (const row of heat) if (row.bucket >= 0 && row.bucket < HEATMAP_BUCKETS) heatmap[row.bucket] = row.count;
  return {
    duration: item?.duration ?? null,
    signals: { fire: fire.map((r) => r.at), chapters: chapters.map((r) => r.at), heatmap },
  };
}

// One encode at a time, behind the scan's own artwork: these are a nicety.
const limit = pLimit(1);
const building = new Set<string>();
const failed = new Set<string>();

function buildInBackground(videoPath: string, mediaItemId: number, contentHash: string | null, offsets: number[], target: string) {
  if (building.has(target) || failed.has(target)) return;
  building.add(target);
  void limit(async () => {
    try {
      await encodePreviewMontage(videoPath, target, offsets);
      await pruneOlderCuts(mediaItemId, contentHash, target);
    } catch (err) {
      failed.add(target);
      console.warn(`hot preview: failed for media item ${mediaItemId}:`, err instanceof Error ? err.message : err);
    } finally {
      building.delete(target);
    }
  });
}

/** Keeps the newest cut and a couple before it; the rest go. */
async function pruneOlderCuts(mediaItemId: number, contentHash: string | null, keep: string): Promise<void> {
  const prefix = prefixFor(mediaItemId, contentHash);
  const names = (await readdir(PREVIEWS_DIR)).filter(
    (name) => name.startsWith(prefix) && name.endsWith(".mp4") && path.join(PREVIEWS_DIR, name) !== keep,
  );
  const dated = await Promise.all(
    names.map(async (name) => {
      const full = path.join(PREVIEWS_DIR, name);
      return { full, mtime: (await stat(full).catch(() => null))?.mtimeMs ?? 0 };
    }),
  );
  dated.sort((a, b) => b.mtime - a.mtime);
  await Promise.all(dated.slice(KEEP_OLDER).map(({ full }) => rm(full, { force: true })));
}

/**
 * The hot cut to serve for this request, or null for the ordinary montage.
 * Missing, it is started in the background and the ordinary one is served.
 *
 * A browser loads a clip in several range requests. A cut is served only
 * once it has been there SETTLE_MS, well past how long loading a clip of a
 * few megabytes takes, so a load already under way when it lands keeps
 * getting the file it started on.
 */
export async function hotPreviewPath(
  profileId: number,
  mediaItemId: number,
  videoPath: string,
  contentHash: string | null,
): Promise<string | null> {
  if (profileId < 0) return null;
  const { signals, duration } = await signalsFor(profileId, mediaItemId);
  const offsets = hotOffsets(signals, duration);
  if (!offsets) return null;

  const target = hotPreviewPathFor(mediaItemId, contentHash, offsets);
  const info = await stat(target).catch(() => null);
  if (!info) {
    buildInBackground(videoPath, mediaItemId, contentHash, offsets, target);
    return null;
  }
  return Date.now() - info.mtimeMs > SETTLE_MS ? target : null;
}
