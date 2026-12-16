// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { access } from "node:fs/promises";
import { and, asc, eq, isNull } from "drizzle-orm";
import pLimit from "p-limit";
import { db } from "../db/client.js";
import { mediaFiles, mediaItemTypes, mediaItems } from "../db/schema.js";
import { recentlyFailed } from "../media/failedArtwork.js";
import { generatePosterFrame, posterPathFor } from "../media/poster.js";
import { generatePreviewClip, previewPathFor } from "../media/preview.js";

/**
 * Builds posters and preview clips after a scan instead of during it.
 *
 * A preview is a few seconds of ffmpeg per video. Built inline, a scan that
 * found a few hundred new files took the better part of an hour, and a server
 * restart part-way threw that work away. Here a scan only indexes; this queue
 * then fills in every poster first (cheap, and what you see on a tile), then
 * every preview. Nothing is stored about what's pending: "missing" is just
 * the cache file not being there, so a restart picks up where it stopped.
 *
 * One at a time by default. Artwork reads seek around the file, and on a
 * spinning disk several at once spend longer moving the head than reading.
 */
const CONCURRENCY = Math.max(1, Number(process.env.ARTWORK_CONCURRENCY) || 1);

export type ArtworkJob = {
  mediaItemId: number;
  path: string;
  contentHash: string | null;
  durationSeconds: number | null;
};

let enabled = false;
let running: Promise<void> | null = null;
let again = false;
let pending = 0;

/** Turned on at boot. Off in tests, which would otherwise run ffmpeg on stub files long after they end. */
export function enableArtworkQueue(): void {
  enabled = true;
  kickArtworkQueue();
}

/** How many posters and previews are still to build, for the scan indicator. */
export function artworkPending(): number {
  return pending;
}

/**
 * Starts a pass if none is running; if one is, asks it to look again when it
 * ends, so files a scan just added are never left waiting for the next scan.
 */
export function kickArtworkQueue(): void {
  if (!enabled) return;
  if (running) {
    again = true;
    return;
  }
  running = (async () => {
    do {
      again = false;
      try {
        await runArtworkPass();
      } catch (err) {
        console.warn("artwork: pass failed:", err instanceof Error ? err.message : err);
      }
    } while (again);
  })().finally(() => {
    running = null;
    pending = 0;
  });
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/** Every present video, oldest first, so a fresh import fills in the order it was found. */
async function videoJobs(): Promise<ArtworkJob[]> {
  return db
    .select({
      mediaItemId: mediaItems.id,
      path: mediaFiles.path,
      contentHash: mediaFiles.contentHash,
      durationSeconds: mediaItems.durationSeconds,
    })
    .from(mediaItems)
    .innerJoin(mediaItemTypes, eq(mediaItemTypes.id, mediaItems.itemTypeId))
    .innerJoin(mediaFiles, eq(mediaFiles.mediaItemId, mediaItems.id))
    .where(and(eq(mediaItemTypes.name, "video"), isNull(mediaItems.missingSince)))
    .orderBy(asc(mediaItems.id));
}

/**
 * The jobs whose artwork of this kind still needs building: not cached, not
 * failed recently. Exported for tests.
 */
export async function missingArtwork(
  jobs: ArtworkJob[],
  kind: "poster" | "preview",
): Promise<ArtworkJob[]> {
  const pathFor = kind === "poster" ? posterPathFor : previewPathFor;
  const out: ArtworkJob[] = [];
  for (const job of jobs) {
    if (recentlyFailed(kind, job.mediaItemId, job.contentHash)) continue;
    if (await exists(pathFor(job.mediaItemId, job.contentHash))) continue;
    out.push(job);
  }
  return out;
}

async function runArtworkPass(): Promise<void> {
  const jobs = await videoJobs();
  const posters = await missingArtwork(jobs, "poster");
  const previews = await missingArtwork(jobs, "preview");
  pending = posters.length + previews.length;
  if (pending === 0) return;

  const limit = pLimit(CONCURRENCY);

  const build = (kind: "poster" | "preview") => async (job: ArtworkJob) => {
    try {
      // An unplugged drive, or a file deleted since the scan: skipped rather
      // than handed to ffmpeg, which would fail and be remembered as failed.
      if (!(await exists(job.path))) return;
      const make = kind === "poster" ? generatePosterFrame : generatePreviewClip;
      await make(job.path, job.mediaItemId, job.contentHash, job.durationSeconds);
    } finally {
      pending = Math.max(0, pending - 1);
    }
  };

  // Posters to the end before any preview: a tile with a still is most of
  // the way there; a preview only matters once you hover it.
  await Promise.all(posters.map((job) => limit(() => build("poster")(job))));
  await Promise.all(previews.map((job) => limit(() => build("preview")(job))));
}
