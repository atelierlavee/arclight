// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { app } from "electron";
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

export function dataPaths() {
  const root = app.getPath("userData");
  return {
    root,
    pgData: path.join(root, "pg"),
    appData: path.join(root, "app-data"),
    backups: path.join(root, "backups"),
    logs: path.join(root, "logs"),
    settings: path.join(root, "settings.json"),
  };
}
