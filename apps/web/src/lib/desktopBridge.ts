// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

/**
 * What the Mac app's preload script puts on the page (desktop/src/preload.ts),
 * typed once here. Absent in a browser, so every helper below is a no-op
 * there and the web app runs exactly as it did.
 *
 * Two windows use it. The main window reports what it is showing and takes
 * orders (navigate, panic) from the menu bar. The companion panel
 * (pages/CompanionPage.tsx) reads that report and asks the main window to
 * open things.
 */

/**
 * What the main window tells the menu bar about itself. The panel shows
 * library content only while `open` is true. The main window reports
 * open only while its library is on screen: unlocked, signed in, not the
 * decoy. Anything else, including no report at all, counts as closed.
 */
export type ShellState = {
  open: boolean;
  discreet: boolean;
  discreetText: boolean;
  /** The discreet blur, as the CSS length the main window uses. */
  discreetBlur: string;
  /** Unwatched arrivals from who you follow, for the count in the menu bar. */
  newDrops: number;
  /** When the newest of them arrived, for "new drop" notifications. */
  newestDropAt: string | null;
  /** The owner profile: the one that can see the Inbox and scan. */
  isOwner: boolean;
  privateViewing: boolean;
  /** Pinned performers, for the panel's row of faces. */
  pins: { id: number; name: string }[];
  /** The session timer's minutes left, for the menu bar; null when none is set. */
  minutesLeft: number | null;
};

/** What's playing in the main window, for the panel's Now playing. */
export type NowPlaying = {
  id: number;
  title: string;
  thumbnailFile: string | null;
  position: number;
  duration: number;
  paused: boolean;
  muted: boolean;
  /** 0 to 1. */
  volume: number;
  hasNext: boolean;
};

/** What the panel can ask the main window to do. */
export type CompanionCommand =
  | {
      type:
        | "toggle-play"
        | "skip-back"
        | "skip-forward"
        | "fire"
        | "next"
        | "mute"
        | "discreet"
        | "private-viewing"
        | "scan";
    }
  | { type: "volume"; value: number }
  | {
      type: "queue-add";
      item: { id: number; title: string; thumbnailFile: string | null; durationSeconds: number | null };
    };

export const CLOSED: ShellState = {
  open: false,
  discreet: false,
  discreetText: false,
  discreetBlur: "18px",
  newDrops: 0,
  newestDropAt: null,
  isOwner: false,
  privateViewing: false,
  pins: [],
  minutesLeft: null,
};

export type DesktopBridge = {
  touchId(purpose: "register" | "privacy" | "login", challenge: string): Promise<string | null>;
  /** Main window: what it is showing now. */
  reportState?(state: ShellState): void;
  /**
   * Main window: the disguise, so the menu bar icon and its tooltip wear it
   * too. Sent whether or not the app is unlocked.
   */
  reportLook?(look: { disguised: boolean; name: string }): void;
  /** Main window: the panel asked for a page. Returns an unsubscribe. */
  onNavigate?(callback: (path: string) => void): () => void;
  /** Main window: the panel opened and wants a fresh report. Returns an unsubscribe. */
  onPing?(callback: () => void): () => void;
  /** Main window: the panic shortcut or button. Returns an unsubscribe. */
  onPanic?(callback: () => void): () => void;
  /** Main window: the Mac is going to sleep or locking its screen. Returns an unsubscribe. */
  onSleep?(callback: () => void): () => void;
  /** Panel: the main window's last report. */
  shellState?(): Promise<ShellState>;
  /** Panel: each new report. Returns an unsubscribe. */
  onShellState?(callback: (state: ShellState) => void): () => void;
  /** Main window: what's playing, or null. */
  reportNowPlaying?(state: NowPlaying | null): void;
  /** Main window: a panel button. Returns an unsubscribe. */
  onCommand?(callback: (command: CompanionCommand) => void): () => void;
  /** Panel: what's playing now. */
  nowPlaying?(): Promise<NowPlaying | null>;
  /** Panel: each change to what's playing. Returns an unsubscribe. */
  onNowPlaying?(callback: (state: NowPlaying | null) => void): () => void;
  /** Panel: the search shortcut was pressed. Returns an unsubscribe. */
  onFocusSearch?(callback: () => void): () => void;
  /** Panel: show the main window at this path. */
  openInMain?(path: string): void;
  /** Panel: bring the main window forward, wherever it is. */
  showMain?(): void;
  /** Panel: act in the main window. */
  command?(command: CompanionCommand): void;
  /** Panel: lock and hide everything. */
  panic?(): void;
};

declare global {
  interface Window {
    arcDesktop?: DesktopBridge;
  }
}

export const desktop = (): DesktopBridge | undefined =>
  typeof window === "undefined" ? undefined : window.arcDesktop;

/** True inside the Mac app, which has the menu bar companion. */
export const hasCompanion = (): boolean => typeof desktop()?.reportState === "function";

export function reportShellState(state: ShellState): void {
  desktop()?.reportState?.(state);
}

export function onDesktopNavigate(callback: (path: string) => void): () => void {
  return desktop()?.onNavigate?.(callback) ?? (() => {});
}

export function onDesktopPanic(callback: () => void): () => void {
  return desktop()?.onPanic?.(callback) ?? (() => {});
}

export function onDesktopSleep(callback: () => void): () => void {
  return desktop()?.onSleep?.(callback) ?? (() => {});
}

/**
 * Only paths inside the library, never another origin: the panel builds
 * them, but the main process and the page both check again.
 */
export function isAppPath(path: unknown): path is string {
  return typeof path === "string" && path.startsWith("/") && !path.startsWith("//") && path.length <= 2000;
}

export function onDesktopCommand(callback: (command: CompanionCommand) => void): () => void {
  return desktop()?.onCommand?.(callback) ?? (() => {});
}

export function reportNowPlaying(state: NowPlaying | null): void {
  desktop()?.reportNowPlaying?.(state);
}
