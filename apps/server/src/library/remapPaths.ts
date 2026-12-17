// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { access } from "node:fs/promises";
import { sql } from "drizzle-orm";
import { db } from "../db/client.js";

/** One folder that moved: every stored path at or under `from` moves to `to`. */
export type PathMove = { from: string; to: string };

// Every column that stores an absolute path into the library. A new one has
// to be added here, or a library moved between machines keeps pointing at
// the old location for that table.
const PATH_TABLES = ["library_roots", "media_files", "albums"] as const;

function clean(folder: string): string {
  // "/media/" and "/media" are the same folder; a trailing slash would make
  // the prefix match nothing.
  return folder.length > 1 ? folder.replace(/\/+$/, "") : folder;
}

/**
 * Rewrites stored library paths from one location to another.
 *
 * For a library that moved without its files changing: the Docker setup
 * stores paths as the container sees them (/media/..., /host/volumes/...),
 * which mean nothing to the Mac app reading the same files directly. Only
 * whole folders match — `/media` moves `/media/a.mp4`, never `/mediafoo`.
 * One transaction, so a failure leaves every path as it was.
 */
export async function remapLibraryPaths(moves: PathMove[]): Promise<number> {
  const valid = moves
    .map((move) => ({ from: clean(move.from), to: clean(move.to) }))
    .filter((move) => move.from.startsWith("/") && move.to.startsWith("/") && move.from !== move.to);
  if (valid.length === 0) return 0;

  return db.transaction(async (tx) => {
    let updated = 0;
    for (const table of PATH_TABLES) {
      // Each row moves at most once, by the first rule that matches it.
      const cases = valid.map(
        (move) => sql`when path = ${move.from} or starts_with(path, ${move.from + "/"})
          then ${move.to} || substr(path, ${move.from.length + 1})`,
      );
      const matches = valid.map(
        (move) => sql`(path = ${move.from} or starts_with(path, ${move.from + "/"}))`,
      );
      const result = await tx.execute(sql`
        update ${sql.identifier(table)}
        set path = case ${sql.join(cases, sql` `)} else path end
        where ${sql.join(matches, sql` or `)}
      `);
      updated += result.rowCount ?? 0;
    }
    return updated;
  });
}

/**
 * How many of a sample of the library's files exist where the database says.
 *
 * Sampled rather than exhaustive: this answers "did the move point at the
 * right folders", which a few dozen files settle, and a whole library on a
 * slow external drive would take minutes to stat.
 */
export async function samplePathsExist(limit = 50): Promise<{ checked: number; found: number; missingExample: string | null }> {
  const rows = await db.execute<{ path: string }>(
    sql`select path from media_files order by random() limit ${limit}`,
  );
  let found = 0;
  let missingExample: string | null = null;
  for (const { path } of rows.rows) {
    try {
      await access(path);
      found += 1;
    } catch {
      missingExample ??= path;
    }
  }
  return { checked: rows.rows.length, found, missingExample };
}
