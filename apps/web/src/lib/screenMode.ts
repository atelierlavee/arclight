// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { desktop } from "./desktopBridge";

/**
 * The Mac app's mode: Focus (the timer cover is up) or Arc Light, kept
 * across quitting and reopening, so the app comes back as it was left.
 *
 * - The panic key, the panic shortcut and the menu bar's Panic put it in
 *   Focus; Escape twice out of the timer puts it in Arc Light.
 * - In Arc Light mode the lock screen is Arc Light's (logo, "Unlock Arc
 *   Light"), and the Dock and menu bar icons are too (desktop/src/main.ts).
 * - In Focus mode the app opens straight into the timer.
 *
 * Only in the Mac app. A browser keeps the cover for the tab's session and
 * dresses its lock screen as Focus, as before (components/AppOpenGate.tsx).
 *
 * A bare key, not a per-profile one: it describes the screen, like the
 * window layout, and is needed before anyone is signed in.
 */

export type ScreenMode = "focus" | "arclight";

const STORAGE_KEY = "arclight:mac-screen";
const CHANGE_EVENT = "arclight:mac-screen-change";

export function inMacApp(): boolean {
  return desktop() !== undefined;
}

export function readScreenMode(): ScreenMode {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "focus" ? "focus" : "arclight";
  } catch {
    return "arclight";
  }
}

export function setScreenMode(mode: ScreenMode): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, mode);
  } catch {
    // Without storage the mode still holds until the app quits.
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function onScreenModeChange(callback: () => void): () => void {
  window.addEventListener(CHANGE_EVENT, callback);
  return () => window.removeEventListener(CHANGE_EVENT, callback);
}
