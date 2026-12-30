// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { basename } from "node:path";
import { stat } from "node:fs/promises";
import { and, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import pLimit from "p-limit";
import { anyInt } from "../db/anyOf.js";
import { db } from "../db/client.js";
import {
  albums,
  libraryRoots,
  mediaFiles,
  mediaItemTypes,
  mediaItems,
  performers,
  scanJobs,
  studios,
} from "../db/schema.js";
import { fileByStudio } from "../library/studioCategory.js";
import { probeMetadata, probeVideo } from "../metadata/videoProbe.js";
import { backfillAudioCodec, needsAudioCodec } from "../media/audioCodecBackfill.js";
import { probePhoto } from "../metadata/photoExif.js";
import { getReady } from "../library/getReady.js";
import { kickArtworkQueue } from "./artworkQueue.js";
import {
  classifyByExtension,
  mimeTypeFor,
  titleFromFilename,
  type MediaKind,
} from "./classify.js";
import { normalizeName, performerNameFromPath, studioNameFromPath } from "./performerNames.js";
import {
  purgeEmptyEntities,
  recomputeScope,
  sweepOrphanedArtwork,
} from "../library/scope.js";
import { partialContentHash } from "./hash.js";
import { walk } from "./walk.js";
import { logActivity } from "../activity/log.js";
import { applyRenames } from "../library/syncNames.js";

// Files indexed at once. Low on purpose: on a spinning disk, several files
// read in parallel measured slower in total than one after another, the head
// seeking between them. Raise it for an SSD.
const CONCURRENCY = Math.max(1, Number(process.env.SCAN_CONCURRENCY) || 2);

// -1 is a synchronous "reserved" placeholder, distinct from both null (idle)
// and a real job id — see the race-condition note in startScan below.
let runningJobId: number | null = null;

/**
 * Marks scan jobs still "running" from a previous process as failed.
 *
 * `runningJobId` lives in memory, so a crash or restart mid-scan leaves its
 * row saying "running" for ever. Called once at boot, before any scan can
 * start, when by definition nothing is running.
 */
export async function failInterruptedScans(): Promise<void> {
  await db
    .update(scanJobs)
    .set({
      status: "failed",
      finishedAt: new Date(),
      error: "The server stopped while this scan was running.",
    })
    .where(eq(scanJobs.status, "running"));
}

export function isScanRunning(): boolean {
  return runningJobId !== null;
}

/**
 * `renameFileIds`: files to rename to the names the app gives them before the
 * walk, when the scan is a Sync the owner confirmed (library/syncNames.ts).
 * Before rather than after, so the walk finds them under their new names and
 * counts nothing as moved or missing.
 */
export async function startScan(options: { renameFileIds?: number[] } = {}): Promise<number> {
  if (runningJobId !== null) {
    throw new Error("A scan is already running");
  }

  // Reserve the slot synchronously, before the first `await`. Node's event
  // loop can interleave two near-simultaneous requests between the check
  // above and the `db.insert` below; without this, both could read
  // `runningJobId === null` and both start a scan.
  runningJobId = -1;

  let job: typeof scanJobs.$inferSelect;
  try {
    [job] = await db.insert(scanJobs).values({ status: "running" }).returning();
  } catch (err) {
    runningJobId = null;
    throw err;
  }
  runningJobId = job.id;

  // Fire and forget: the caller polls GET /api/scan/:id for progress.
  // Errors are recorded on the job row itself inside runScan.
  void runScan(job.id, options.renameFileIds ?? []);

  return job.id;
}

/**
 * The one-column bump for a file outcome.
 *
 * A lookup rather than a switch at the call site so the set of outcomes and
 * the set of columns cannot drift apart: adding an outcome without a column
 * fails to compile here rather than silently counting nothing.
 */
function outcomeIncrement(outcome: FileOutcome | "failed") {
  switch (outcome) {
    case "new":
      return { itemsNew: sql`${scanJobs.itemsNew} + 1` };
    case "updated":
      return { itemsUpdated: sql`${scanJobs.itemsUpdated} + 1` };
    case "moved":
      return { itemsMoved: sql`${scanJobs.itemsMoved} + 1` };
    case "skipped":
      return { itemsSkipped: sql`${scanJobs.itemsSkipped} + 1` };
    case "failed":
      return { itemsFailed: sql`${scanJobs.itemsFailed} + 1` };
  }
}

async function runScan(jobId: number, renameFileIds: number[]): Promise<void> {
  // Declared outside the try so the failure path can wait for them too. If
  // the walk itself threw part-way, files already handed to p-limit keep
  // running; clearing runningJobId under them would let a second scan (or a
  // restore) start while they were still writing.
  const tasks: Promise<void>[] = [];
  try {
    if (renameFileIds.length > 0) {
      const { renamed, failed } = await applyRenames(renameFileIds);
      await db
        .update(scanJobs)
        .set({ itemsRenamed: renamed, renamesFailed: failed })
        .where(eq(scanJobs.id, jobId));
    }

    const typeRows = await db.select().from(mediaItemTypes);
    const itemTypeIdByKind = new Map(typeRows.map((t) => [t.name, t.id]));

    const roots = await db
      .select({
        id: libraryRoots.id,
        libraryId: libraryRoots.libraryId,
        path: libraryRoots.path,
      })
      .from(libraryRoots);

    const seenPaths = new Set<string>();
    const limit = pLimit(CONCURRENCY);

    // Directories the walk couldn't read. Any root containing one is left out
    // of the missing-file pass below, so an unplugged drive can't flag the
    // whole library as gone.
    const unreadable = new Set<string>();

    // The whole walk first, then the files: listing folders takes seconds
    // even on a large drive, and knowing the total up front is what lets the
    // progress bar show a share instead of only a count.
    const found: { filePath: string; kind: MediaKind; root: (typeof roots)[number] }[] = [];
    for (const root of roots) {
      for await (const filePath of walk(root.path, unreadable)) {
        const kind = classifyByExtension(filePath);
        if (!kind) continue;
        seenPaths.add(filePath);
        found.push({ filePath, kind, root });
      }
    }
    await db.update(scanJobs).set({ filesTotal: found.length }).where(eq(scanJobs.id, jobId));

    for (const { filePath, kind, root } of found) {
      tasks.push(
        limit(() => scanOneFile(jobId, filePath, kind, root, itemTypeIdByKind)),
      );
    }

    await Promise.all(tasks);
    // After the walk: whether a directory is an album depends on files the
    // walk may not have reached yet, so deciding per-file would give
    // different answers depending on the order things happened to be visited.
    await assignAlbums(roots);
    const fullyReadRoots = roots
      .map((r) => r.path)
      .filter(
        (rootPath) =>
          ![...unreadable].some(
            (dir) => dir === rootPath || dir.startsWith(rootPath + "/"),
          ),
      );
    const missing = await markMissingFiles(seenPaths, fullyReadRoots);
    // Reconciles anything the per-file writes above couldn't know about — a
    // file whose folder was removed mid-scan, say.
    await recomputeScope();
    await purgeEmptyEntities();
    // Cached artwork for items that no longer exist. Everything here is
    // regenerable, so deleting too much only costs CPU, never data.
    await sweepOrphanedArtwork();

    const [finished] = await db
      .update(scanJobs)
      .set({
        status: "completed",
        finishedAt: new Date(),
        itemsMissing: missing,
      })
      .where(eq(scanJobs.id, jobId))
      .returning();

    // The summary goes into the activity log as well as onto the job row, so
    // "what did the scan on Tuesday do" is answerable after the next scan has
    // replaced the latest-job view (§19).
    await logActivity("scan", "Library scan completed", {
      jobId,
      new: finished?.itemsNew ?? 0,
      updated: finished?.itemsUpdated ?? 0,
      moved: finished?.itemsMoved ?? 0,
      missing: finished?.itemsMissing ?? 0,
      skipped: finished?.itemsSkipped ?? 0,
      failed: finished?.itemsFailed ?? 0,
      renamed: finished?.itemsRenamed ?? 0,
      renamesFailed: finished?.renamesFailed ?? 0,
    });
    // Posters and previews for whatever the scan found, in the background.
    kickArtworkQueue();
    getReady();
  } catch (err) {
    // Never rejects (scanOneFile catches its own errors), so this only waits.
    await Promise.allSettled(tasks);
    // Guarded: runScan is fired with `void`, and app.ts exits the process on
    // an unhandled rejection. A database outage that failed the scan would
    // otherwise fail this bookkeeping too and take the server down with it.
    try {
      await db
        .update(scanJobs)
        .set({
          status: "failed",
          finishedAt: new Date(),
          error: err instanceof Error ? err.message : String(err),
        })
        .where(eq(scanJobs.id, jobId));
      await logActivity("scan", "Library scan failed", { jobId });
    } catch (bookkeepingErr) {
      console.error("scan: could not record failure of job", jobId, bookkeepingErr);
    }
  } finally {
    runningJobId = null;
  }
}

/**
 * Processes one file and records its outcome, never throwing.
 *
 * Every task is created during the walk but only awaited after it, so a task
 * that rejected in the meantime had no handler attached — an unhandled
 * rejection, which app.ts turns into a process exit. A file deleted between
 * the walk and the stat, or one ffprobe or the database chokes on, took the
 * whole server down. Isolated here instead: logged, counted as failed, and
 * the scan carries on with everything else.
 */
async function scanOneFile(
  jobId: number,
  filePath: string,
  kind: MediaKind,
  root: { id: number; libraryId: number; path: string },
  itemTypeIdByKind: Map<string, number>,
): Promise<void> {
  let outcome: FileOutcome | "failed";
  try {
    outcome = await processFile(filePath, kind, root, itemTypeIdByKind);
  } catch (err) {
    console.warn(
      `scan: skipped ${filePath}:`,
      err instanceof Error ? err.message : err,
    );
    outcome = "failed";
  }

  try {
    // Atomic DB-side increments: concurrent tasks finishing out of order must
    // not clobber each other's counts (a JS-side counter read-then-write
    // across an `await` would race here). The outcome tally has exactly the
    // same hazard as filesScanned, so it is incremented the same way and in
    // the same statement.
    await db
      .update(scanJobs)
      .set({
        filesScanned: sql`${scanJobs.filesScanned} + 1`,
        ...outcomeIncrement(outcome),
      })
      .where(eq(scanJobs.id, jobId));
  } catch (err) {
    // A progress counter is not worth crashing for; the end-of-scan steps
    // will surface a real database outage on their own.
    console.warn("scan: could not update progress:", err instanceof Error ? err.message : err);
  }
}

/**
 * What a scan did to one file, for the "What Changed" summary (§15).
 *
 * "skipped" means known and unchanged — most files, on every scan after the
 * first. It is reported rather than left out because a summary of all zeroes
 * cannot otherwise be told apart from a scan that looked at nothing.
 */
export type FileOutcome = "new" | "updated" | "moved" | "skipped";

async function processFile(
  filePath: string,
  kind: MediaKind,
  root: { id: number; libraryId: number; path: string },
  itemTypeIdByKind: Map<string, number>,
): Promise<FileOutcome> {
  const libraryId = root.libraryId;
  const stats = await stat(filePath);

  const [existingFile] = await db
    .select()
    .from(mediaFiles)
    .where(eq(mediaFiles.path, filePath));

  if (existingFile) {
    await clearMissingSince(existingFile.mediaItemId);

    const unchanged =
      Number(existingFile.sizeBytes) === stats.size &&
      existingFile.mtime.getTime() === stats.mtime.getTime();

    if (unchanged) {
      if (kind === "video") {
        // Videos scanned before the audio codec was recorded get it now, once;
        // afterwards this is a cheap check that finds nothing to do.
        const [item] = await db
          .select({ extraMetadata: mediaItems.extraMetadata })
          .from(mediaItems)
          .where(eq(mediaItems.id, existingFile.mediaItemId));
        if (item && needsAudioCodec(item.extraMetadata)) {
          await backfillAudioCodec(existingFile.mediaItemId);
        }
        await backfillProbe(existingFile.mediaItemId, filePath);
      }
      return "skipped";
    }

    // The file was rewritten in place (re-encoded, trimmed, replaced). Artwork
    // is keyed by hash, so the new one has the artwork queue build a fresh
    // poster and preview after the scan.
    const contentHash = await partialContentHash(filePath, stats.size);
    await db
      .update(mediaFiles)
      .set({ sizeBytes: stats.size, mtime: stats.mtime, contentHash })
      .where(eq(mediaFiles.id, existingFile.id));

    if (kind === "video") {
      // Duration and codec describe the old encode too. Re-probed here rather
      // than left to backfillProbe, which only fills a *missing* duration —
      // and the preview offsets are computed from this one.
      await reprobeVideo(existingFile.mediaItemId, filePath);
    }
    return "updated";
  }

  const contentHash = await partialContentHash(filePath, stats.size);

  // Same content already tracked at a different path: treat as a move/rename
  // rather than a new item, so tags/collections attached later won't be lost.
  const moved = await claimMovedFile(filePath, contentHash, stats, root.id);
  if (moved) {
    // Only where the file lives changes. Nothing about the video is read
    // from its name or folder, so renaming it in Finder after a StashDB
    // lookup keeps every detail as it was.
    await clearMissingSince(moved.mediaItemId);
    return "moved";
  }

  const itemTypeId = itemTypeIdByKind.get(kind);
  if (!itemTypeId) {
    throw new Error(
      `Missing media_item_types row for "${kind}" — did seeding run?`,
    );
  }

  // The file name only gives a starting title, tidied up, for the Inbox's
  // StashDB search to begin from. Performers, studio, date and story come
  // from that lookup or from you, never from the name or its folders.
  const title = titleFromFilename(filePath);
  let durationSeconds: number | null = null;
  let takenAt: Date | null = null;
  let extraMetadata: Record<string, unknown>;

  if (kind === "video") {
    const probe = await probeVideo(filePath);
    durationSeconds = probe.durationSeconds;
    extraMetadata = probeMetadata(probe);
  } else {
    const exif = await probePhoto(filePath);
    takenAt = exif.takenAt;
    extraMetadata = { cameraModel: exif.cameraModel, gps: exif.gps };
  }

  // One transaction for the pair. An item inserted without its file — the
  // file insert failing on a unique path, or the process dying between the
  // two — is invisible to every path-based lookup, so no later scan could
  // ever find and repair it; it just sat there as an empty tile.
  const item = await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(mediaItems)
      .values({
        libraryId,
        itemTypeId,
        title,
        durationSeconds,
        takenAt,
        extraMetadata,
      })
      .returning();

    await tx.insert(mediaFiles).values({
      mediaItemId: created.id,
      path: filePath,
      rootId: root.id,
      sizeBytes: stats.size,
      mtime: stats.mtime,
      contentHash,
      mimeType: mimeTypeFor(filePath),
    });
    return created;
  });

  // A new video goes straight into the first home tile; setting its studio
  // later (StashDB or by hand) refiles it.
  await fileByStudio([item.id]);

  await logActivity("add", `Added "${title}"`, { kind }, item.id);

  return "new";
}

/**
 * Finds a known file this one is a move of, and re-points it here.
 *
 * Equal content is necessary but not sufficient. Two copies of the same video
 * hash identically, and treating the second as a "move" of the first while
 * the first is still on disk made them flip-flop: each scan dragged the one
 * row back and forth between the two paths, rewriting its title and
 * performers every time. A move therefore also requires that the old path is
 * gone; while it still exists, this is a copy and becomes an item of its own.
 *
 * Empty files are never matched. They all hash the same, so every zero-byte
 * placeholder would otherwise be a "move" of every other.
 *
 * The re-point is conditional on the row still having the old path, so two
 * copies of a moved file processed concurrently can't both claim it: the
 * loser finds nothing updated and is added as a new item instead.
 */
async function claimMovedFile(
  filePath: string,
  contentHash: string,
  stats: { size: number; mtime: Date },
  rootId: number,
): Promise<{ mediaItemId: number } | null> {
  if (stats.size === 0) return null;

  const candidates = await db
    .select({
      id: mediaFiles.id,
      path: mediaFiles.path,
      mediaItemId: mediaFiles.mediaItemId,
    })
    .from(mediaFiles)
    .where(eq(mediaFiles.contentHash, contentHash));

  for (const candidate of candidates) {
    if (candidate.path === filePath) continue;
    if (await pathExists(candidate.path)) continue; // a copy, not a move

    const claimed = await db
      .update(mediaFiles)
      .set({
        path: filePath,
        sizeBytes: stats.size,
        mtime: stats.mtime,
        rootId,
      })
      .where(and(eq(mediaFiles.id, candidate.id), eq(mediaFiles.path, candidate.path)))
      .returning({ mediaItemId: mediaFiles.mediaItemId });
    if (claimed.length > 0) return claimed[0];
  }
  return null;
}

async function pathExists(filePath: string): Promise<boolean> {
  try {
    await stat(filePath);
    return true;
  } catch (err) {
    // Only "it isn't there" means moved. A permission error or an unplugged
    // drive's EIO says nothing about where the file went, and guessing
    // "moved" there would steal the item from a file that still exists.
    const code = (err as NodeJS.ErrnoException).code;
    return !(code === "ENOENT" || code === "ENOTDIR");
  }
}

/** Refreshes what ffprobe says about a video whose file changed in place. */
async function reprobeVideo(mediaItemId: number, filePath: string): Promise<void> {
  const probe = await probeVideo(filePath);
  // A failed probe (timeout, ffprobe missing) returns all nulls; keep what we
  // had rather than wiping a known duration on a transient failure.
  if (probe.durationSeconds === null && probe.codec === null) return;

  const [item] = await db
    .select({ extraMetadata: mediaItems.extraMetadata })
    .from(mediaItems)
    .where(eq(mediaItems.id, mediaItemId));
  if (!item) return;

  await db
    .update(mediaItems)
    .set({
      durationSeconds: probe.durationSeconds,
      extraMetadata: {
        ...((item.extraMetadata as Record<string, unknown> | null) ?? {}),
        ...probeMetadata(probe),
      },
      updatedAt: new Date(),
    })
    .where(eq(mediaItems.id, mediaItemId));
}

/**
 * Resolves a performer name to its id, creating the row if needed.
 *
 * Written to survive the race that CONCURRENCY makes routine: two files under
 * the same folder are processed at once, both miss the lookup, and both
 * insert. Without onConflictDoNothing the second insert raises a unique
 * violation, which propagates out of processFile and fails the entire scan.
 */
async function ensurePerformerId(rawName: string): Promise<number> {
  const name = normalizeName(rawName);

  // lower(a) = lower(b) rather than ilike: `_` and `%` are LIKE wildcards, so
  // a performer named "Alice_B" would ilike-match "AliceXB". It also lets
  // Postgres use the lower(name) unique index.
  const findId = async (): Promise<number | null> => {
    const [row] = await db
      .select({ id: performers.id })
      .from(performers)
      .where(sql`lower(${performers.name}) = lower(${name})`);
    return row?.id ?? null;
  };

  const existing = await findId();
  if (existing !== null) return existing;

  const [created] = await db
    .insert(performers)
    .values({ name })
    .onConflictDoNothing()
    .returning();
  if (created) return created.id;

  // Lost the race — the winner's row is there now.
  const raced = await findId();
  if (raced === null) throw new Error(`Could not resolve performer "${name}"`);
  return raced;
}

async function ensureStudioId(rawName: string): Promise<number> {
  const name = normalizeName(rawName);

  const findId = async (): Promise<number | null> => {
    const [row] = await db
      .select({ id: studios.id })
      .from(studios)
      .where(sql`lower(${studios.name}) = lower(${name})`);
    return row?.id ?? null;
  };

  const existing = await findId();
  if (existing !== null) return existing;

  const [created] = await db
    .insert(studios)
    .values({ name })
    .onConflictDoNothing()
    .returning();
  if (created) return created.id;

  const raced = await findId();
  if (raced === null) throw new Error(`Could not resolve studio "${name}"`);
  return raced;
}

/**
 * Groups each directory of photos into an album.
 *
 * Only directories that actually contain a photo qualify. Without that every
 * video folder would become a meaningless one-item album, and the section
 * would be mostly noise.
 *
 * The album's video gets the same `albumId` as its photos: a scene is the
 * video and its stills together, so "this album's video" stays one lookup
 * rather than another path-prefix comparison.
 */
async function assignAlbums(roots: { path: string }[]): Promise<void> {
  const rows = await db
    .select({
      itemId: mediaItems.id,
      path: mediaFiles.path,
      typeName: mediaItemTypes.name,
      albumId: mediaItems.albumId,
      missing: mediaItems.missingSince,
    })
    .from(mediaFiles)
    .innerJoin(mediaItems, eq(mediaItems.id, mediaFiles.mediaItemId))
    .innerJoin(mediaItemTypes, eq(mediaItems.itemTypeId, mediaItemTypes.id));

  // Group by directory in JS rather than SQL: the same string handling the
  // gallery endpoint uses, and it avoids a regex over every row.
  const byDirectory = new Map<string, typeof rows>();
  for (const row of rows) {
    const directory = row.path.slice(0, row.path.lastIndexOf("/"));
    if (!directory) continue;
    const list = byDirectory.get(directory) ?? [];
    list.push(row);
    byDirectory.set(directory, list);
  }

  for (const [directory, items] of byDirectory) {
    // A photo whose file is gone must not conjure an album. Rows outlive
    // their files by design — the scanner flags `missingSince` rather than
    // deleting, so an unplugged drive can't destroy metadata — but a folder
    // that exists only in the database is not something to browse.
    //
    // Only album *creation* is gated this way: items already linked keep
    // their albumId, so an album on a temporarily absent drive survives.
    if (!items.some((i) => i.typeName === "photo" && i.missing === null))
      continue;

    const root = roots.find(
      (r) => directory === r.path || directory.startsWith(r.path + "/"),
    );
    const title = normalizeName(basename(directory)) || directory;
    const performerName = root
      ? performerNameFromPath(root.path, `${directory}/x`)
      : null;
    const studioName = root
      ? studioNameFromPath(root.path, `${directory}/x`)
      : null;

    // Resolved once and reused for the insert and the rescan update, so a
    // folder later filed under a different performer or studio folder is
    // followed rather than keeping its first-seen credit. A folder that names
    // neither leaves whatever the album already has.
    const performerId = performerName
      ? await ensurePerformerId(performerName)
      : null;
    const studioId = studioName ? await ensureStudioId(studioName) : null;

    const [album] = await db
      .insert(albums)
      .values({ path: directory, title, performerId, studioId })
      // Unique on path, so a rescan updates the derived fields instead of
      // failing or duplicating.
      .onConflictDoUpdate({
        target: albums.path,
        set: {
          title,
          ...(performerId !== null ? { performerId } : {}),
          ...(studioId !== null ? { studioId } : {}),
        },
      })
      .returning();

    // The scene's video, when the photos live in a subfolder.
    //
    // A very common layout is a scene folder holding the video with an
    // `Images/` (or `Stills/`, or whatever it is called) subfolder beside it.
    // Grouping strictly by directory puts the two in different buckets, so
    // the album was built from the photos alone and the video was left with
    // no albumId — which is what made the gallery strip under the player
    // empty for every scene organised that way.
    //
    // Only the immediate parent, and only when this directory has no video of
    // its own: the parent is the scene, and reaching any further up would
    // attach a studio-wide folder of artwork to every video beneath it.
    const parent = directory.slice(0, directory.lastIndexOf("/"));
    const parentVideos =
      !items.some((i) => i.typeName === "video") && parent
        ? (byDirectory.get(parent) ?? []).filter((i) => i.typeName === "video")
        : [];

    const needsLinking = [...items, ...parentVideos]
      .filter((i) => i.albumId !== album.id)
      .map((i) => i.itemId);
    if (needsLinking.length > 0) {
      await db
        .update(mediaItems)
        .set({ albumId: album.id })
        .where(inArray(mediaItems.id, needsLinking));
    }

  }
}

/**
 * Fills probe fields an older scan didn't record. Posters and previews are
 * the artwork queue's job (artworkQueue.ts), after the scan.
 */
async function backfillProbe(mediaItemId: number, filePath: string): Promise<void> {
  const [item] = await db
    .select()
    .from(mediaItems)
    .where(eq(mediaItems.id, mediaItemId));
  if (!item) return;

  const extraMetadata =
    item.extraMetadata !== null && typeof item.extraMetadata === "object"
      ? (item.extraMetadata as Record<string, unknown>)
      : {};

  // Fill missing probe fields on the next scan. This also backfills audio
  // codecs for existing libraries so direct-play decisions can include audio.
  let durationSeconds = item.durationSeconds;
  const needsProbe =
    durationSeconds === null ||
    !("audioCodec" in extraMetadata) ||
    ("codec" in extraMetadata && !("bitrateKbps" in extraMetadata));
  if (needsProbe) {
    const probe = await probeVideo(filePath);
    if (probe.durationSeconds !== null) durationSeconds = probe.durationSeconds;
    if (probe.durationSeconds !== null || probe.codec !== null || probe.audioCodec !== null) {
      await db
        .update(mediaItems)
        .set({
          durationSeconds,
          extraMetadata: {
            ...extraMetadata,
            ...probeMetadata(probe),
          },
        })
        .where(eq(mediaItems.id, mediaItemId));
    }
  }
}

async function clearMissingSince(mediaItemId: number): Promise<void> {
  // Conditional, because every known file passes through here on every scan:
  // an unconditional UPDATE wrote (and WAL-logged, and bloated) a row per file
  // per scan to change nothing.
  await db
    .update(mediaItems)
    .set({ missingSince: null })
    .where(and(eq(mediaItems.id, mediaItemId), isNotNull(mediaItems.missingSince)));
}

/**
 * Flags items whose file has disappeared from a folder we're still watching.
 *
 * Scoped to the configured roots on purpose: a file under a folder you've
 * stopped scanning hasn't gone anywhere, so calling it "missing" is wrong and
 * floods the library with warnings the moment you reorganise. Those items are
 * simply left alone.
 */
async function markMissingFiles(
  seenPaths: Set<string>,
  rootPaths: string[],
): Promise<number> {
  const allFiles = await db
    .select({ path: mediaFiles.path, mediaItemId: mediaFiles.mediaItemId })
    .from(mediaFiles);
  const now = new Date();
  // Counted here rather than re-queried afterwards: this is the only place
  // that knows which items went missing *on this scan*, as opposed to which
  // are missing in total — the latter includes everything that vanished
  // during previous scans and never came back.
  let newlyMissing = 0;

  const isWatched = (filePath: string): boolean =>
    rootPaths.some(
      (root) => filePath === root || filePath.startsWith(root + "/"),
    );

  const unseenItemIds = new Set<number>();
  for (const file of allFiles) {
    if (seenPaths.has(file.path)) continue;
    if (!isWatched(file.path)) continue;
    unseenItemIds.add(file.mediaItemId);
  }
  if (unseenItemIds.size === 0) return 0;

  // One statement rather than a select and an update per file. The
  // `missing_since is null` condition is what makes the count "newly missing
  // on this scan": items already flagged by an earlier scan are left alone
  // and so aren't returned.
  const flagged = await db
    .update(mediaItems)
    .set({ missingSince: now })
    .where(
      and(
        anyInt(mediaItems.id, [...unseenItemIds]),
        isNull(mediaItems.missingSince),
      ),
    )
    .returning({ id: mediaItems.id });
  newlyMissing = flagged.length;

  return newlyMissing;
}
