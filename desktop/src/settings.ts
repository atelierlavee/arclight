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
  /**
   * The global panic shortcut, as an Electron accelerator, or "" for none.
   * Works from any app: locks Arc Light and hides it.
   */
  panicShortcut: string;
  /** Show the session timer's time left beside the menu bar icon, while one runs. */
  showTimeLeft: boolean;
  /** Show the count of new drops beside the menu bar icon. */
  showDropCount: boolean;
  /** A macOS notification when someone you follow gets a new video. */
  notifyNewDrops: boolean;
  /** The newest drop already notified (or seen at first), so each is told once. */
  lastNotifiedDropAt?: string;
  /** The global shortcut that opens the panel at its search box, or "" for none. */
  searchShortcut: string;
  /**
   * Local AI through Ollama on this Mac: search by meaning, More like this,
   * and Ask in ⌘K. Off by default; nothing leaves the Mac either way.
   */
  localAi: boolean;
  /**
   * Blank the app's windows in screen sharing, screenshots and screen
   * recordings. Only software capture: a camera pointed at the screen still
   * sees them.
   */
  hideFromCapture: boolean;
  /** Where Ollama listens, if not its default. */
  ollamaUrl?: string;
  /** The chat model for Ask, if not the server's default (a 4B model sized for 8 GB). */
  aiChatModel?: string;
};

/** Ollama's own default address. */
export const DEFAULT_OLLAMA_URL = "http://127.0.0.1:11434";

/** ⌃⌥⌘H. Plain ⌘⇧H is Finder's "Home folder". */
export const DEFAULT_PANIC_SHORTCUT = "Control+Alt+Command+H";
/** ⌃⌥⌘K. Not ⌃⌥Space: macOS switches input sources with it. */
export const DEFAULT_SEARCH_SHORTCUT = "Control+Alt+Command+K";

const secret = () => randomBytes(32).toString("hex");

export function loadSettings(): Settings {
  const file = dataPaths().settings;
  const defaults: Settings = {
    lanAccess: false,
    port: 47300,
    dbPassword: secret(),
    desktopKey: secret(),
    panicShortcut: DEFAULT_PANIC_SHORTCUT,
    showTimeLeft: true,
    showDropCount: false,
    notifyNewDrops: false,
    searchShortcut: DEFAULT_SEARCH_SHORTCUT,
    localAi: false,
    hideFromCapture: true,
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
