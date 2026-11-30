// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import path from "node:path";

// Directory prefixes that are filesystem bookkeeping rather than content.
// Without this, a file inside .Trash-1000/ or @eaDir/ would create a
// performer named after the junk directory.
const IGNORED_SEGMENT_PREFIXES = [".", "@", "#"];

/**
 * Collapses a raw name to its canonical form.
 *
 * NFC normalisation is load-bearing on macOS: readdir returns decomposed
 * filenames, so a folder named "José" arrives as "José" while the
 * browser sends the composed form. `lower()` does not equate the two, and
 * you would end up with two performers whose names render identically.
 */
export function normalizeName(raw: string): string {
  return raw.normalize("NFC").replace(/\s+/g, " ").trim();
}

/**
 * The performer implied by a folder's location: the first path segment below
 * the library root, when the file is nested at all. Only photo albums use
 * this now; a video's details come from StashDB or from you, never from where
 * its file sits.
 */
export function performerNameFromPath(rootPath: string, filePath: string): string | null {
  const relative = path.relative(rootPath, filePath);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) return null;

  const segments = relative.split(/[\\/]/);
  if (segments.length < 2) return null;

  const top = normalizeName(segments[0]);
  if (!top) return null;
  if (IGNORED_SEGMENT_PREFIXES.some((prefix) => top.startsWith(prefix))) return null;
  // A bare year directory is a date, not a person. This is a plain rejection
  // rather than an attempt to parse meaning out of the name.
  if (/^\d{4}$/.test(top)) return null;

  return top;
}

/**
 * The studio implied by a file's location: the second path segment, when a
 * file is nested one level deeper than the performer folder.
 *
 *     <root>/<Performer>/<Studio>/file.mp4
 *
 * Same guards as the performer equivalent, and for the same reasons: a
 * bookkeeping directory or a bare year is a fact about the filing, not a
 * studio. Returns null at any other depth, so a file sitting directly in a
 * performer folder is unaffected.
 */
export function studioNameFromPath(rootPath: string, filePath: string): string | null {
  const relative = path.relative(rootPath, filePath);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) return null;

  const segments = relative.split(/[\\/]/);
  // 3 segments is <Performer>/<Studio>/<file> — fewer means no studio folder.
  if (segments.length < 3) return null;

  const studio = normalizeName(segments[1]);
  if (!studio) return null;
  if (IGNORED_SEGMENT_PREFIXES.some((prefix) => studio.startsWith(prefix))) return null;
  if (/^\d{4}$/.test(studio)) return null;

  return studio;
}
