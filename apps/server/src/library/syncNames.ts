// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { stat } from "node:fs/promises";
import path from "node:path";
import { and, asc, eq, inArray, isNotNull } from "drizzle-orm";
import { db } from "../db/client.js";
import {
  mediaFiles,
  mediaItemPerformers,
  mediaItemTypes,
  mediaItems,
  performers,
  studios,
} from "../db/schema.js";
import { checkBaseName, suggestedBaseName } from "./fileName.js";
import { isOffline, renameFile } from "./renameFile.js";

/**
 * Sync keeps each approved video's file name on disk in step with the app.
 *
 * Nothing is queued when a title changes. The name a file should have is
 * worked out from the video as it is now, at Sync time, so an edit to the
 * title, studio, date or cast made anywhere (and with the drive unplugged)
 * is picked up, and so is every video approved before renaming existed.
 *
 * A name chosen by hand — typed in the Inbox, or kept in Sync's review — is
 * stored with the suggestion it was chosen over (`nameBasis`). While the
 * suggestion is still that, the hand-picked name stands; once the video's
 * details change, the suggestion moves and Sync offers it instead.
 */

type Facts = {
  title: string;
  releaseDate: string | null;
  studioName: string | null;
};

/**
 * Cast names per item, in the order they were added. Ordered so the
 * suggestion is the same on every call: an unordered list would offer a
 * different name for the same video from one Sync to the next.
 */
async function castFor(itemIds: number[]): Promise<Map<number, string[]>> {
  const byItem = new Map<number, string[]>();
  if (itemIds.length === 0) return byItem;
  const rows = await db
    .select({ mediaItemId: mediaItemPerformers.mediaItemId, name: performers.name })
    .from(mediaItemPerformers)
    .innerJoin(performers, eq(performers.id, mediaItemPerformers.performerId))
    .where(inArray(mediaItemPerformers.mediaItemId, itemIds))
    .orderBy(asc(mediaItemPerformers.addedAt), asc(performers.id));
  for (const row of rows) {
    const list = byItem.get(row.mediaItemId) ?? [];
    list.push(row.name);
    byItem.set(row.mediaItemId, list);
  }
  return byItem;
}

/** The suggested base name for each of `itemIds`; null when one has no studio or title. */
export async function suggestedNamesFor(itemIds: number[]): Promise<Map<number, string | null>> {
  const out = new Map<number, string | null>();
  if (itemIds.length === 0) return out;
  const items = await db
    .select({
      id: mediaItems.id,
      title: mediaItems.title,
      releaseDate: mediaItems.releaseDate,
      studioName: studios.name,
    })
    .from(mediaItems)
    .leftJoin(studios, eq(studios.id, mediaItems.studioId))
    .where(inArray(mediaItems.id, itemIds));
  const cast = await castFor(itemIds);
  for (const item of items) out.set(item.id, suggest(item, cast.get(item.id) ?? []));
  return out;
}

function suggest(item: Facts, cast: string[]): string | null {
  return suggestedBaseName({
    studio: item.studioName,
    performers: cast,
    date: item.releaseDate,
    title: item.title,
  });
}

/**
 * The base name a file should have, or null to leave it as it is. A
 * hand-picked name stands while the suggestion is the one it was chosen
 * over; otherwise the suggestion, if there is one.
 */
export function expectedName(
  suggestion: string | null,
  file: { customName: string | null; nameBasis: string | null },
): string | null {
  if (file.customName !== null && file.nameBasis === suggestion) return file.customName;
  return suggestion;
}

export type PlannedRename = {
  fileId: number;
  itemId: number;
  title: string;
  /** For the video's poster in the lists (thumbnailUrl's cache key). */
  thumbnailFile: string | null;
  from: string;
  to: string;
  /** Why the last attempt failed, if one did. */
  error: string | null;
};

export type SyncPlan = {
  renames: PlannedRename[];
  /** Renames that wait for a drive that isn't plugged in. */
  offline: number;
  /**
   * Those renames themselves, old name to new. Known without the drive: both
   * names come from the database. Listed apart from `renames` because Sync
   * can't act on them until the drive is back.
   */
  waiting: PlannedRename[];
};

type Candidate = PlannedRename & { path: string; rootId: number | null };

/** Every approved video whose first file's name differs from the one the app gives it. */
async function candidates(only?: number[]): Promise<Candidate[]> {
  const videoTypeIds = db
    .select({ id: mediaItemTypes.id })
    .from(mediaItemTypes)
    .where(eq(mediaItemTypes.name, "video"));
  const items = await db
    .select({
      id: mediaItems.id,
      title: mediaItems.title,
      thumbnailFile: mediaItems.thumbnailFile,
      releaseDate: mediaItems.releaseDate,
      studioName: studios.name,
    })
    .from(mediaItems)
    .leftJoin(studios, eq(studios.id, mediaItems.studioId))
    .where(
      and(
        inArray(mediaItems.itemTypeId, videoTypeIds),
        isNotNull(mediaItems.triagedAt),
        eq(mediaItems.inScope, true),
      ),
    );
  if (items.length === 0) return [];
  const itemIds = items.map((i) => i.id);

  // The first file of each item, the one the Inbox renames. Ordered by id so
  // the first seen per item is the first file.
  const files = await db
    .select({
      id: mediaFiles.id,
      mediaItemId: mediaFiles.mediaItemId,
      path: mediaFiles.path,
      rootId: mediaFiles.rootId,
      customName: mediaFiles.customName,
      nameBasis: mediaFiles.nameBasis,
      renameError: mediaFiles.renameError,
    })
    .from(mediaFiles)
    .where(inArray(mediaFiles.mediaItemId, itemIds))
    .orderBy(asc(mediaFiles.id));
  const firstFile = new Map<number, (typeof files)[number]>();
  for (const file of files) if (!firstFile.has(file.mediaItemId)) firstFile.set(file.mediaItemId, file);

  const cast = await castFor(itemIds);
  const wanted = only ? new Set(only) : null;
  const out: Candidate[] = [];
  for (const item of items) {
    const file = firstFile.get(item.id);
    if (!file) continue;
    if (wanted && !wanted.has(file.id)) continue;
    const name = expectedName(suggest(item, cast.get(item.id) ?? []), file);
    if (name === null) continue;

    const current = path.basename(file.path);
    const extension = path.extname(current);
    const checked = checkBaseName(name, extension);
    if ("error" in checked) continue;
    const to = checked.name + extension;
    if (to === current) continue;
    out.push({
      fileId: file.id,
      itemId: item.id,
      title: item.title,
      thumbnailFile: item.thumbnailFile,
      from: current,
      to,
      error: file.renameError,
      path: file.path,
      rootId: file.rootId,
    });
  }
  return out.sort((a, b) => a.from.localeCompare(b.from));
}

/**
 * What a Sync would rename, for the review shown before anything changes.
 * A file whose drive isn't plugged in is counted rather than listed.
 */
export async function planRenames(): Promise<SyncPlan> {
  const renames: PlannedRename[] = [];
  const waiting: PlannedRename[] = [];
  for (const c of await candidates()) {
    const present = await stat(c.path).then(
      () => true,
      () => false,
    );
    const { path: _path, rootId: _rootId, ...row } = c;
    if (present) {
      renames.push(row);
    } else if (await isOffline({ id: c.fileId, path: c.path, rootId: c.rootId })) {
      waiting.push(row);
    }
    // Neither: the file is gone with its drive plugged in. That is the
    // missing-file manager's business, not a rename.
  }
  return { renames, offline: waiting.length, waiting };
}

/**
 * Renames the given files to the names the app gives them, one at a time so
 * two can't race for one name. Each file's target is worked out again here,
 * not taken from the review, so an edit made since the review still counts.
 */
export async function applyRenames(fileIds: number[]): Promise<{ renamed: number; failed: number }> {
  if (fileIds.length === 0) return { renamed: 0, failed: 0 };
  let renamed = 0;
  let failed = 0;
  for (const c of await candidates(fileIds)) {
    const stem = c.to.slice(0, c.to.length - path.extname(c.to).length);
    let result;
    try {
      result = await renameFile({ id: c.fileId, path: c.path, rootId: c.rootId }, stem);
    } catch (err) {
      result = { status: "failed" as const, error: err instanceof Error ? err.message : String(err) };
    }
    if (result.status === "renamed") {
      renamed += 1;
    } else if (result.status === "failed" || result.status === "queued") {
      failed += 1;
      const error = result.status === "queued" ? "The drive isn't connected" : result.error;
      await db.update(mediaFiles).set({ renameError: error }).where(eq(mediaFiles.id, c.fileId));
    }
  }
  return { renamed, failed };
}

/**
 * Leaves these files named as they are: records each current name as chosen
 * by hand, over the suggestion as it is now, so Sync stops offering them
 * until the video's details change.
 */
export async function keepNames(fileIds: number[]): Promise<void> {
  for (const c of await candidates(fileIds)) {
    const [item] = [...(await suggestedNamesFor([c.itemId])).values()];
    const current = path.basename(c.path);
    await db
      .update(mediaFiles)
      .set({
        customName: current.slice(0, current.length - path.extname(current).length),
        nameBasis: item ?? null,
        renameError: null,
      })
      .where(eq(mediaFiles.id, c.fileId));
  }
}
