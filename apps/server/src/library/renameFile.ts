// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { readdir, rename, stat } from "node:fs/promises";
import path from "node:path";
import { asc, eq } from "drizzle-orm";
import { db } from "../db/client.js";
import { libraryRoots, mediaFiles } from "../db/schema.js";
import { parseSubtitleName } from "../media/subtitles.js";
import { checkBaseName } from "./fileName.js";

/**
 * Renames a video's file on disk, in the folder it is already in.
 *
 * Never a move: a scene's photo album is linked to its video by sharing a
 * folder, so changing only the name leaves that link alone. Subtitles beside
 * the video (`old.srt`, `old.en.srt`) follow it, as they are found by name.
 *
 * The disk is changed first and the database after; if the database refuses,
 * the file is put back, so the two never disagree about where the file is.
 * A scan running meanwhile is harmless either way: it finds the renamed file
 * by its content hash and records the same new path.
 *
 * With the drive unplugged the rename is "queued": nothing is written, and
 * the next Sync renames the file, as it renames every approved video whose
 * name on disk differs from the one the app gives it (library/syncNames.ts).
 */

export type RenameResult =
  | { status: "renamed"; from: string; to: string }
  | { status: "unchanged" }
  | { status: "queued"; to: string }
  | { status: "failed"; error: string; code: "invalid" | "taken" | "readonly" | "missing" | "error" };

export type FileRow = { id: number; path: string; rootId: number | null };

/** The item's first file — the one the Inbox shows — or null when it has none. */
export async function primaryFile(mediaItemId: number): Promise<FileRow | null> {
  const [file] = await db
    .select({ id: mediaFiles.id, path: mediaFiles.path, rootId: mediaFiles.rootId })
    .from(mediaFiles)
    .where(eq(mediaFiles.mediaItemId, mediaItemId))
    .orderBy(asc(mediaFiles.id))
    .limit(1);
  return file ?? null;
}

/** `baseName` is the new name without its extension; the file keeps its own. */
export async function renameMediaFile(mediaItemId: number, baseName: string): Promise<RenameResult> {
  const file = await primaryFile(mediaItemId);
  if (!file) return { status: "unchanged" };
  return renameFile(file, baseName);
}

const exists = (p: string) =>
  stat(p).then(
    () => true,
    () => false,
  );

/**
 * Whether a file that can't be found is on a drive that isn't plugged in,
 * rather than gone. Its folder must be missing as well as its library root:
 * a folder that is there with the file not in it means the file really went.
 * A file with no root (its folder was removed from the library) is never
 * offline, only missing.
 */
export async function isOffline(file: FileRow): Promise<boolean> {
  if (await exists(path.dirname(file.path))) return false;
  if (file.rootId === null) return false;
  const [root] = await db
    .select({ path: libraryRoots.path })
    .from(libraryRoots)
    .where(eq(libraryRoots.id, file.rootId));
  return root !== undefined && !(await exists(root.path));
}

export async function renameFile(file: FileRow, baseName: string): Promise<RenameResult> {
  const directory = path.dirname(file.path);
  const oldName = path.basename(file.path);
  const extension = path.extname(oldName);

  const checked = checkBaseName(baseName, extension);
  if ("error" in checked) return { status: "failed", error: checked.error, code: "invalid" };

  const newName = checked.name + extension;
  if (newName === oldName) return { status: "unchanged" };
  const target = path.join(directory, newName);

  let source;
  try {
    source = await stat(file.path);
  } catch {
    if (await isOffline(file)) return { status: "queued", to: newName };
    return { status: "failed", error: "The file isn't where the library last saw it", code: "missing" };
  }

  // rename() would silently replace a file already there. A name that differs
  // only in letter case is the same file on a case-insensitive drive, which
  // is not a clash.
  try {
    const existing = await stat(target);
    if (existing.ino !== source.ino || existing.dev !== source.dev) {
      return { status: "failed", error: `A file named "${newName}" is already in that folder`, code: "taken" };
    }
  } catch {
    // Nothing there: free to use.
  }

  try {
    await rename(file.path, target);
  } catch (err) {
    return describeFailure(err);
  }

  try {
    await db.update(mediaFiles).set({ path: target, renameError: null }).where(eq(mediaFiles.id, file.id));
  } catch (err) {
    await rename(target, file.path).catch(() => {});
    throw err;
  }

  await renameSubtitles(directory, oldName, newName);
  return { status: "renamed", from: oldName, to: newName };
}

async function renameSubtitles(directory: string, oldName: string, newName: string): Promise<void> {
  const oldStem = oldName.slice(0, oldName.length - path.extname(oldName).length);
  const newStem = newName.slice(0, newName.length - path.extname(newName).length);
  let names: string[];
  try {
    names = await readdir(directory);
  } catch {
    return;
  }
  for (const name of names) {
    if (!parseSubtitleName(oldName, name)) continue;
    const renamed = newStem + name.slice(oldStem.length);
    const target = path.join(directory, renamed);
    // Best effort: a subtitle already named for the new video is left alone.
    const taken = await stat(target).then(
      () => true,
      () => false,
    );
    if (!taken) await rename(path.join(directory, name), target).catch(() => {});
  }
}

function describeFailure(err: unknown): RenameResult {
  const code = (err as NodeJS.ErrnoException).code;
  if (code === "EROFS" || code === "EACCES" || code === "EPERM") {
    return {
      status: "failed",
      error: "The library folder isn't writable, so the file can't be renamed",
      code: "readonly",
    };
  }
  if (code === "ENOENT") {
    return { status: "failed", error: "The file isn't where the library last saw it", code: "missing" };
  }
  return { status: "failed", error: `Couldn't rename the file (${code ?? "unknown error"})`, code: "error" };
}
