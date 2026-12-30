// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { nativeImage, screen, type NativeImage, type Rectangle } from "electron";
import path from "node:path";

/**
 * The menu bar companion's pieces that don't need the app's state: what the
 * main window may report, where the panel goes, and the menu bar icons.
 * main.ts wires them up.
 */

/** Mirrors ShellState in apps/web src/lib/desktopBridge.ts. */
export type ShellState = {
  open: boolean;
  discreet: boolean;
  discreetText: boolean;
  discreetBlur: string;
  newDrops: number;
  /** When the newest of them arrived, for "new drop" notifications. */
  newestDropAt: string | null;
  isOwner: boolean;
  privateViewing: boolean;
  /** Pinned performers, for the panel's row of faces. */
  pins: { id: number; name: string }[];
  /** The session timer's minutes left; null when none is set. */
  minutesLeft: number | null;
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

const isId = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value > 0 && value < 2 ** 31;
const text = (value: unknown, max: number): string | null =>
  typeof value === "string" && value.trim() ? value.slice(0, max) : null;
const count = (value: unknown, max = 9999): number =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(0, Math.trunc(value))) : 0;

/**
 * What the page sent, made safe: anything unexpected counts as closed, so a
 * broken report can only ever hide the panel's content, never show it.
 */
export function readShellState(raw: unknown): ShellState {
  if (!raw || typeof raw !== "object") return CLOSED;
  const value = raw as Record<string, unknown>;
  if (value.open !== true) return CLOSED;
  const blur = typeof value.discreetBlur === "string" && /^\d+(\.\d+)?(px|rem|em)$/.test(value.discreetBlur)
    ? value.discreetBlur
    : CLOSED.discreetBlur;
  const newest = typeof value.newestDropAt === "string" && !Number.isNaN(Date.parse(value.newestDropAt))
    ? value.newestDropAt
    : null;
  const pins = Array.isArray(value.pins)
    ? value.pins
        .filter((pin): pin is { id: number; name: string } =>
          Boolean(pin) && isId((pin as { id?: unknown }).id) && text((pin as { name?: unknown }).name, 80) !== null)
        .slice(0, 12)
        .map((pin) => ({ id: pin.id, name: pin.name.slice(0, 80) }))
    : [];
  return {
    open: true,
    // Unclear means on: blurring by mistake is the safe side.
    discreet: value.discreet !== false,
    discreetText: value.discreetText === true,
    discreetBlur: blur,
    newDrops: count(value.newDrops),
    newestDropAt: newest,
    isOwner: value.isOwner === true,
    privateViewing: value.privateViewing === true,
    pins,
    minutesLeft: typeof value.minutesLeft === "number" ? count(value.minutesLeft) : null,
  };
}

/**
 * What stands beside the menu bar icon: the session timer's time left, then
 * the count of new drops. Nothing while locked or disguised. Discreet mode
 * hides the count but not the time, which says nothing about what it's for.
 */
export function trayTitle(
  state: ShellState,
  show: { timeLeft: boolean; dropCount: boolean; disguised: boolean },
): string {
  if (!state.open || show.disguised) return "";
  const parts: string[] = [];
  if (show.timeLeft && state.minutesLeft !== null) parts.push(`${state.minutesLeft}m`);
  if (show.dropCount && !state.discreet && state.newDrops > 0) parts.push(String(state.newDrops));
  return parts.join(" · ");
}

/** What's playing in the main window. Mirrors NowPlaying in desktopBridge.ts. */
export type NowPlaying = {
  id: number;
  title: string;
  thumbnailFile: string | null;
  position: number;
  duration: number;
  paused: boolean;
  muted: boolean;
  volume: number;
  hasNext: boolean;
};

export function readNowPlaying(raw: unknown): NowPlaying | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  if (!isId(value.id)) return null;
  const seconds = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.min(v, 1e6) : 0);
  return {
    id: value.id,
    title: text(value.title, 300) ?? "",
    thumbnailFile: text(value.thumbnailFile, 300),
    position: seconds(value.position),
    duration: seconds(value.duration),
    paused: value.paused !== false,
    muted: value.muted === true,
    volume: typeof value.volume === "number" && Number.isFinite(value.volume) ? Math.min(1, Math.max(0, value.volume)) : 1,
    hasNext: value.hasNext === true,
  };
}

/** What the panel may ask the main window to do. Mirrors CompanionCommand. */
export type CompanionCommand =
  | { type: "toggle-play" | "skip-back" | "skip-forward" | "fire" | "next" | "mute" | "discreet" | "private-viewing" | "scan" }
  | { type: "volume"; value: number }
  | { type: "queue-add"; item: { id: number; title: string; thumbnailFile: string | null; durationSeconds: number | null } };

const SIMPLE = new Set(["toggle-play", "skip-back", "skip-forward", "fire", "next", "mute", "discreet", "private-viewing", "scan"]);

export function readCommand(raw: unknown): CompanionCommand | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  if (typeof value.type !== "string") return null;
  if (SIMPLE.has(value.type)) return { type: value.type } as CompanionCommand;
  if (value.type === "volume" && typeof value.value === "number" && Number.isFinite(value.value)) {
    return { type: "volume", value: Math.min(1, Math.max(0, value.value)) };
  }
  if (value.type === "queue-add" && value.item && typeof value.item === "object") {
    const item = value.item as Record<string, unknown>;
    if (!isId(item.id)) return null;
    return {
      type: "queue-add",
      item: {
        id: item.id,
        title: text(item.title, 300) ?? "",
        thumbnailFile: text(item.thumbnailFile, 300),
        durationSeconds: typeof item.durationSeconds === "number" && Number.isFinite(item.durationSeconds) ? item.durationSeconds : null,
      },
    };
  }
  return null;
}

export type Look = { disguised: boolean; name: string };
export const REAL_LOOK: Look = { disguised: false, name: "Arc Light" };

export function readLook(raw: unknown): Look {
  if (!raw || typeof raw !== "object") return REAL_LOOK;
  const value = raw as Record<string, unknown>;
  if (value.disguised !== true) return REAL_LOOK;
  const name = typeof value.name === "string" ? value.name.trim().slice(0, 40) : "";
  return { disguised: true, name: name || "Notes" };
}

/** Only paths inside the library: never another origin. */
export function isAppPath(path: unknown): path is string {
  return typeof path === "string" && path.startsWith("/") && !path.startsWith("//") && path.length <= 2000;
}

export const PANEL_WIDTH = 360;
export const PANEL_HEIGHT = 580;
const GAP = 6;

/**
 * Under the menu bar icon, centred on it and kept on its screen. Above it
 * instead if the icon is at the bottom of the screen.
 */
export function panelPosition(icon: Rectangle): { x: number; y: number } {
  const area = screen.getDisplayMatching(icon).workArea;
  const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);
  const x = clamp(
    Math.round(icon.x + icon.width / 2 - PANEL_WIDTH / 2),
    area.x + GAP,
    area.x + area.width - PANEL_WIDTH - GAP,
  );
  const below = icon.y < area.y + area.height / 2;
  const y = below ? icon.y + icon.height + GAP : icon.y - PANEL_HEIGHT - GAP;
  return { x, y: clamp(y, area.y, area.y + area.height - PANEL_HEIGHT) };
}

// --- menu bar icons --------------------------------------------------------

/**
 * The disguise's icon, drawn here: macOS tints a template to suit the menu
 * bar, light or dark, so only the alpha matters. 18pt, at 2x.
 */
const SIZE = 36;

function draw(coverage: (x: number, y: number) => boolean): NativeImage {
  const pixels = Buffer.alloc(SIZE * SIZE * 4);
  const SAMPLES = 4;
  for (let py = 0; py < SIZE; py++) {
    for (let px = 0; px < SIZE; px++) {
      let hits = 0;
      for (let sy = 0; sy < SAMPLES; sy++) {
        for (let sx = 0; sx < SAMPLES; sx++) {
          if (coverage(px + (sx + 0.5) / SAMPLES, py + (sy + 0.5) / SAMPLES)) hits++;
        }
      }
      // BGRA, black: the template's colour is ignored, only its alpha used.
      pixels[(py * SIZE + px) * 4 + 3] = Math.round((hits / (SAMPLES * SAMPLES)) * 255);
    }
  }
  const image = nativeImage.createFromBitmap(pixels, { width: SIZE, height: SIZE, scaleFactor: 2 });
  image.setTemplateImage(true);
  return image;
}

/**
 * The app's "al" monogram, in one colour, as on the app icon. Rendered from
 * type ahead of time (build/trayTemplate.png and its @2x), since there is no
 * font to draw with here. The "Template" name, and the call below, let macOS
 * tint it for a light or dark menu bar.
 */
export function monogramIcon(): NativeImage {
  const image = nativeImage.createFromPath(path.join(__dirname, "trayTemplate.png"));
  image.setTemplateImage(true);
  return image;
}

/** Under a disguise: a plain page with two lines, which says nothing. */
export function plainIcon(): NativeImage {
  return draw((x, y) => {
    const inPage = x >= 9 && x <= 27 && y >= 5 && y <= 31;
    const inside = x >= 11.5 && x <= 24.5 && y >= 7.5 && y <= 28.5;
    const line = x >= 14 && x <= 22 && ((y >= 13 && y <= 15) || (y >= 19 && y <= 21));
    return (inPage && !inside) || line;
  });
}
