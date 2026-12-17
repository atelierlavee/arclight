// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dataPaths } from "./paths";

export type Settings = {
  /** The library folder chosen at setup. Unset until setup has run. */
  mediaFolder?: string;
  stashdbApiKey?: string;
  tpdbApiKey?: string;
  /** Where backups go; defaults to the data folder's backups/. */
  backupFolder?: string;
  /** Let phones and TVs on the network reach the library while the app runs. */
  lanAccess: boolean;
  /** The server's port. Kept stable: the page's local storage is per port. */
  port: number;
  /** The database role's password; Postgres listens on 127.0.0.1 only. */
  dbPassword: string;
  /** Shared with the server, to sign Touch ID unlocks (server api/desktopUnlock.ts). */
  desktopKey: string;
  /** A backup in the backups folder to restore on the next start (first run only). */
  pendingImport?: string;
  windowBounds?: { x: number; y: number; width: number; height: number };
};

const secret = () => randomBytes(32).toString("hex");

export function loadSettings(): Settings {
  const file = dataPaths().settings;
  const defaults: Settings = {
    lanAccess: false,
    port: 47300,
    dbPassword: secret(),
    desktopKey: secret(),
  };
  if (!existsSync(file)) return defaults;
  return { ...defaults, ...(JSON.parse(readFileSync(file, "utf8")) as Partial<Settings>) };
}

export function saveSettings(settings: Settings): void {
  const file = dataPaths().settings;
  // Written aside and renamed, so a crash mid-write never leaves half a file
  // and with it a database password nobody knows any more.
  writeFileSync(`${file}.tmp`, JSON.stringify(settings, null, 2), { mode: 0o600 });
  renameSync(`${file}.tmp`, file);
}
