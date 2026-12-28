// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { app } from "electron";
import { existsSync, renameSync } from "node:fs";
import path from "node:path";

/** `npm run dev`: server from source with tsx watch, UI from Vite. */
export const isDev = process.env.ARC_LIGHT_DEV === "1";

/** The repository, in dev; the server and binaries come from it then. */
const repoRoot = path.resolve(__dirname, "../..");

/** Where the bundled programs and the server live. */
export function bundle() {
  const resources = isDev ? path.join(repoRoot, "desktop/resources") : process.resourcesPath;
  return {
    pgBin: path.join(resources, "pgsql/bin"),
    toolsBin: path.join(resources, "bin"),
    // Packaged: the staged build. Dev: the source, run with tsx.
    serverDir: isDev ? path.join(repoRoot, "apps/server") : path.join(resources, "server"),
  };
}

/**
 * Everything the app keeps, under one folder: ~/Library/Application
 * Support/Arc Light (or "Arc Light Dev", so developing never touches the
 * real library). Set before `ready`, so Electron's own data lands there too.
 */
export function useDataFolder(): void {
  const name = isDev ? "Arc Light Dev" : "Arc Light";
  app.setPath("userData", path.join(app.getPath("appData"), name));
}

/**
 * The posters, previews, sprites and stills. Spotlight skips any folder whose
 * name ends in ".noindex", so none of them turn up in Spotlight searches,
 * Recents or Quick Look suggestions.
 */
const APP_DATA = "app-data.noindex";
/** Where they lived before, renamed once by moveAppDataOutOfSpotlight. */
const OLD_APP_DATA = "app-data";

export function dataPaths() {
  const root = app.getPath("userData");
  return {
    root,
    pgData: path.join(root, "pg"),
    appData: path.join(root, APP_DATA),
    backups: path.join(root, "backups"),
    logs: path.join(root, "logs"),
    settings: path.join(root, "settings.json"),
  };
}

/**
 * Renames the old "app-data" folder to its ".noindex" name, once. Run before
 * the server starts, so it finds every image where it expects them and
 * regenerates nothing. Returns whether it moved anything.
 *
 * When both folders exist the old one is left alone: renaming over the new
 * one would throw away whatever the server has written there since.
 * Spotlight forgets what it had indexed under the old path by itself.
 */
export function moveAppDataOutOfSpotlight(root = app.getPath("userData")): boolean {
  const from = path.join(root, OLD_APP_DATA);
  const to = path.join(root, APP_DATA);
  if (!existsSync(from) || existsSync(to)) return false;
  renameSync(from, to);
  return true;
}
