// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { readFile } from "node:fs/promises";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { db } from "../db/client.js";
import { mediaFiles, mediaItemMarkers, mediaItems, mediaItemTypes, photoEmbeddings, videoFrameEmbeddings, visualIndex } from "../db/schema.js";
import { ensureScrubSprite, spritePathFor } from "../media/scrubSprite.js";
import { getOrCreatePhotoThumbnail } from "../media/thumbnails.js";
import { busyReason } from "./busy.js";
import { embedImages, IMAGE_MODEL, visualSearchEnabled, type ImageSource } from "./clip.js";

/**
 * Builds the visual-search index in the background: a vector per photo, and
 * vectors for moments in each video.
 *
 * - Photos: their generated thumbnail (never the full original).
 * - Videos: the seek-bar sprite's frames, one every ~10 s, the sprite built
 *   first if the video was never scrubbed. Videos with ThePornDB chapters
 *   go first: position chapters learn from them. Runs of near-identical frames are
 *   kept once: a long static shot is one moment, not twenty.
 *
 * Polite on a small Mac: it checks busyReason() before every item and stops
 * the pass when a video plays, Ask answers, or (on macOS) the Mac is on
 * battery or in use, and tries again a few minutes later. visual_index
 * records what's done, so a stopped pass loses nothing and a restart picks
 * up where it left off.
 */

const PHOTO_BATCH = 8;
const FRAME_BATCH = 8;
/** Frames closer than this to the last one kept are the same moment. */
const SAME_MOMENT = 0.95;
/** After a change through the API, look this much later. */
const CHECK_DELAY_MS = 2 * 60_000;
/** When the machine is busy, try again after this. */
const BUSY_RETRY_MS = 5 * 60_000;
const SAFETY_INTERVAL_MS = 30 * 60_000;
/** The first pass waits this long after boot, so starting up stays quick. */
const BOOT_DELAY_MS = 2 * 60_000;

let enabled = false;
let running: Promise<void> | null = null;
let again = false;
let delayed: NodeJS.Timeout | null = null;

/** Turned on at boot when local AI and pgvector are both there. Off in tests. */
export function enableImageQueue(): void {
  if (!visualSearchEnabled()) return;
  enabled = true;
  later(BOOT_DELAY_MS);
  setInterval(kickImageQueue, SAFETY_INTERVAL_MS).unref();
}

/** Whether a pass is working now (scene reading waits for it). */
export function imageQueueRunning(): boolean {
  return running !== null;
}

/** Asks for a pass a little later, folding a burst of changes into one. */
export function scheduleImageCheck(): void {
  if (enabled) later(CHECK_DELAY_MS);
}

function later(ms: number): void {
  if (delayed) clearTimeout(delayed);
  delayed = setTimeout(() => {
    delayed = null;
    kickImageQueue();
  }, ms);
  delayed.unref();
}

export function kickImageQueue(): void {
  if (!enabled) return;
  if (running) {
    again = true;
    return;
  }
  running = (async () => {
    do {
      again = false;
      try {
        const outcome = await runImagePass();
        if (outcome.stoppedBecause) {
          console.info(`ai: visual index paused (${outcome.stoppedBecause}); trying again in a few minutes`);
          later(BUSY_RETRY_MS);
          break;
        }
      } catch (err) {
        console.warn("ai: visual index pass failed:", err instanceof Error ? err.message : err);
      }
    } while (again);
  })().finally(() => {
    running = null;
  });
}

type Candidate = {
  id: number;
  type: string;
  path: string;
  contentHash: string | null;
  durationSeconds: number | null;
};

/** What a pass did; exported for tests. */
export type PassOutcome = { photos: number; videos: number; stoppedBecause: string | null };

function sourceHashOf(c: Candidate): string {
  const file = c.contentHash ?? c.path;
  return c.type === "video" ? `${file}:${c.durationSeconds ?? 0}` : file;
}

/** Items whose index is missing, from another model, or from an older file. */
async function staleItems(): Promise<Candidate[]> {
  const rows = await db
    .select({
      id: mediaItems.id,
      type: mediaItemTypes.name,
      path: mediaFiles.path,
      contentHash: mediaFiles.contentHash,
      durationSeconds: mediaItems.durationSeconds,
      model: visualIndex.model,
      sourceHash: visualIndex.sourceHash,
    })
    .from(mediaItems)
    .innerJoin(mediaItemTypes, eq(mediaItems.itemTypeId, mediaItemTypes.id))
    .innerJoin(mediaFiles, eq(mediaFiles.mediaItemId, mediaItems.id))
    .leftJoin(visualIndex, eq(visualIndex.mediaItemId, mediaItems.id))
    .where(
      and(
        inArray(mediaItemTypes.name, ["photo", "video"]),
        eq(mediaItems.inScope, true),
        isNull(mediaItems.missingSince),
      ),
    )
    .orderBy(mediaItems.id);
  // An item with several files is indexed from its first.
  const seen = new Set<number>();
  const stale: Candidate[] = [];
  for (const r of rows) {
    if (seen.has(r.id)) continue;
    seen.add(r.id);
    const c: Candidate = { id: r.id, type: r.type, path: r.path, contentHash: r.contentHash, durationSeconds: r.durationSeconds };
    if (r.model !== IMAGE_MODEL || r.sourceHash !== sourceHashOf(c)) stale.push(c);
  }
  // Photos first: each is one cheap picture, so they're searchable soon.
  // Then videos with ThePornDB chapters, the examples position chapters
  // learn from (library/positionChapters.ts), so they can start after one
  // evening rather than once the whole library is done.
  const chaptered = new Set(
    (await db.selectDistinct({ id: mediaItemMarkers.mediaItemId }).from(mediaItemMarkers)).map((r) => r.id),
  );
  const videos = stale.filter((c) => c.type === "video");
  return [
    ...stale.filter((c) => c.type === "photo"),
    ...videos.filter((c) => chaptered.has(c.id)),
    ...videos.filter((c) => !chaptered.has(c.id)),
  ];
}

async function markDone(c: Candidate, ok: boolean, tx: Pick<typeof db, "insert"> = db): Promise<void> {
  await tx
    .insert(visualIndex)
    .values({ mediaItemId: c.id, model: IMAGE_MODEL, sourceHash: sourceHashOf(c), ok })
    .onConflictDoUpdate({
      target: visualIndex.mediaItemId,
      set: { model: IMAGE_MODEL, sourceHash: sourceHashOf(c), ok, indexedAt: sql`now()` },
    });
}

export async function runImagePass(): Promise<PassOutcome> {
  const stale = await staleItems();
  const outcome: PassOutcome = { photos: 0, videos: 0, stoppedBecause: null };
  if (stale.length === 0) return outcome;
  const started = Date.now();

  const photos = stale.filter((c) => c.type === "photo");
  for (let i = 0; i < photos.length; i += PHOTO_BATCH) {
    outcome.stoppedBecause = await busyReason();
    if (outcome.stoppedBecause) return finish(outcome, started);
    await indexPhotos(photos.slice(i, i + PHOTO_BATCH));
    outcome.photos += Math.min(PHOTO_BATCH, photos.length - i);
  }

  for (const video of stale.filter((c) => c.type === "video")) {
    outcome.stoppedBecause = await busyReason();
    if (outcome.stoppedBecause) return finish(outcome, started);
    if (await indexVideo(video)) outcome.videos++;
  }
  return finish(outcome, started);
}

function finish(outcome: PassOutcome, started: number): PassOutcome {
  if (outcome.photos || outcome.videos) {
    console.info(
      `ai: visual index added ${outcome.photos} photo${outcome.photos === 1 ? "" : "s"} and ` +
        `${outcome.videos} video${outcome.videos === 1 ? "" : "s"} in ${Math.round((Date.now() - started) / 1000)} s`,
    );
  }
  return outcome;
}

async function indexPhotos(batch: Candidate[]): Promise<void> {
  const sources: (ImageSource | null)[] = await Promise.all(
    batch.map(async (c) => {
      const thumb = await getOrCreatePhotoThumbnail(c.path, c.id, c.contentHash).catch(() => null);
      if (!thumb) return null;
      return readFile(thumb)
        .then((buffer) => ({ buffer }))
        .catch(() => null);
    }),
  );
  const present = sources.flatMap((s, i) => (s ? [{ s, c: batch[i] }] : []));
  const vectors = present.length ? await embedImages(present.map((p) => p.s)) : [];
  const vectorOf = new Map(present.map((p, i) => [p.c.id, vectors[i]]));

  await db.transaction(async (tx) => {
    for (const c of batch) {
      const vector = vectorOf.get(c.id);
      if (vector) {
        await tx
          .insert(photoEmbeddings)
          .values({ mediaItemId: c.id, model: IMAGE_MODEL, embedding: vector })
          .onConflictDoUpdate({
            target: photoEmbeddings.mediaItemId,
            set: { model: IMAGE_MODEL, embedding: sql`excluded.embedding` },
          });
      } else {
        await tx.delete(photoEmbeddings).where(eq(photoEmbeddings.mediaItemId, c.id));
      }
      await markDone(c, Boolean(vector), tx);
    }
  });
}

/** True when the video was indexed; false when skipped for now (drive unplugged). */
async function indexVideo(c: Candidate): Promise<boolean> {
  if (!c.durationSeconds) {
    await markDone(c, false);
    return false;
  }
  const info = await ensureScrubSprite(c.path, c.id, c.contentHash, c.durationSeconds);
  // Unplugged drive: not recorded, so it's tried again once it's back.
  if (info === "offline") return false;
  let sheet: Buffer | null = null;
  if (info) sheet = await readFile(spritePathFor(c.id, c.contentHash)).catch(() => null);
  if (!info || !sheet) {
    await markDone(c, false);
    return false;
  }

  const kept: { at: number; vector: number[] }[] = [];
  for (let start = 0; start < info.count; start += FRAME_BATCH) {
    const indexes = Array.from({ length: Math.min(FRAME_BATCH, info.count - start) }, (_, k) => start + k);
    const vectors = await embedImages(
      indexes.map((i) => ({
        buffer: sheet,
        crop: {
          left: (i % info.columns) * info.tileWidth,
          top: Math.floor(i / info.columns) * info.tileHeight,
          width: info.tileWidth,
          height: info.tileHeight,
        },
      })),
    );
    indexes.forEach((i, k) => {
      const vector = vectors[k];
      if (!vector) return;
      const last = kept.at(-1);
      if (last && cosine(last.vector, vector) >= SAME_MOMENT) return;
      kept.push({ at: Math.floor((i + 0.5) * info.interval), vector });
    });
  }

  await db.transaction(async (tx) => {
    await tx.delete(videoFrameEmbeddings).where(eq(videoFrameEmbeddings.mediaItemId, c.id));
    if (kept.length) {
      await tx
        .insert(videoFrameEmbeddings)
        .values(kept.map((k) => ({ mediaItemId: c.id, atSeconds: k.at, model: IMAGE_MODEL, embedding: k.vector })));
    }
    await markDone(c, kept.length > 0, tx);
  });
  return kept.length > 0;
}

function cosine(a: number[], b: number[]): number {
  // Both are unit length, so the dot product is the cosine.
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}
