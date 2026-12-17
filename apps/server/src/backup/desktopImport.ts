// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { writeFile } from "node:fs/promises";
import path from "node:path";
import { hasAnyUser } from "../auth/sessions.js";
import { APP_DATA_ROOT } from "../media/cache.js";
import { remapLibraryPaths, samplePathsExist, type PathMove } from "../library/remapPaths.js";
import { restoreBackup } from "./restore.js";

/** Where the Mac app reads how the import went, once the server is up. */
export const IMPORT_RESULT_FILE = path.join(APP_DATA_ROOT, "import-result.json");

export type ImportResult =
  | { ok: true; source: string; pathsUpdated: number; checked: number; found: number; missingExample: string | null }
  | { ok: false; source: string; error: string };

function parseMoves(value: string | undefined): PathMove[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (move): move is PathMove =>
        typeof move?.from === "string" && typeof move?.to === "string",
    );
  } catch {
    return [];
  }
}

/**
 * Brings an existing library into the Mac app on its first start.
 *
 * The app's setup screen copies the chosen backup into BACKUP_DIR and starts
 * the server with IMPORT_BACKUP naming it, and PATH_REMAP saying where the
 * Docker paths (/media, /host/volumes, /host/home) really are on this Mac.
 * This runs the ordinary restore, then moves the stored paths.
 *
 * Only into an empty database — no account yet. If the app failed to clear
 * IMPORT_BACKUP after a successful import, the next start must not replace
 * the library someone has been using since with the old backup.
 */
export async function runDesktopImport(): Promise<void> {
  const source = process.env.IMPORT_BACKUP?.trim();
  if (!source) return;
  if (await hasAnyUser()) {
    console.warn(`import: skipping ${source} — this library already has an account`);
    return;
  }

  let result: ImportResult;
  try {
    console.log(`import: restoring ${source}`);
    await restoreBackup(source);
    const pathsUpdated = await remapLibraryPaths(parseMoves(process.env.PATH_REMAP));
    const sample = await samplePathsExist();
    console.log(
      `import: done — ${pathsUpdated} paths moved, ${sample.found}/${sample.checked} sampled files found`,
    );
    result = { ok: true, source, pathsUpdated, ...sample };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    console.error(`import: ${source} failed — ${error}`);
    result = { ok: false, source, error };
  }
  await writeFile(IMPORT_RESULT_FILE, JSON.stringify(result, null, 2));
}
