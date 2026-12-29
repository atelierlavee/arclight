// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

/**
 * Player preferences that follow you between videos.
 *
 * The modal remounts its `<video>` when it swaps the muted preview for real
 * playback (`key={mode}`), which throws away everything set imperatively —
 * volume and playback rate included. So these live outside the element and
 * get re-applied whenever a new one loads.
 *
 * Every read and write is wrapped: `localStorage` doesn't just return null in
 * some privacy configurations, it throws on access, and an unguarded read
 * here would take the whole modal down.
 */

import { useSyncExternalStore } from "react";

const VOLUME_KEY = "player-volume";
const RATE_KEY = "player-rate";
const SKIP_KEY = "player-skip-seconds";

/** Rates offered in the speed menu. 1 must be one of them — it's the default. */
export const PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;

export const SKIP_OPTIONS = [5, 10, 15, 30] as const;

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Nothing to do — the preference just won't persist.
  }
}

export function readVolume(): number {
  const stored = read(VOLUME_KEY);
  // The null check has to come first: `Number(null)` is 0, which is a valid
  // volume, so a missing value used to read as "silent" and every video
  // played at zero until the slider was touched.
  if (stored === null) return 1;

  const raw = Number(stored);
  // A stored 0 *is* a real choice, so only values outside the valid range or
  // a non-numeric entry fall back.
  return Number.isFinite(raw) && raw >= 0 && raw <= 1 ? raw : 1;
}

export function writeVolume(volume: number): void {
  write(VOLUME_KEY, String(Math.min(1, Math.max(0, volume))));
}

export function readRate(): number {
  const raw = Number(read(RATE_KEY));
  // Anything outside the offered set falls back to normal speed, so a
  // hand-edited value can't leave playback stuck at an unreachable rate.
  return (PLAYBACK_RATES as readonly number[]).includes(raw) ? raw : 1;
}

export function writeRate(rate: number): void {
  write(RATE_KEY, String(rate));
}

export function readSkipSeconds(): number {
  const raw = Number(read(SKIP_KEY));
  return (SKIP_OPTIONS as readonly number[]).includes(raw) ? raw : 10;
}

export function writeSkipSeconds(seconds: number): void {
  write(SKIP_KEY, String(seconds));
}

/**
 * A video's own picture: brightness, contrast and saturation, as
 * percentages where 100 is the file as it is. Applied as a CSS filter on the
 * playing <video>, so the file is never touched. Kept per video, because a
 * fix for one dark scene would spoil every well-lit one.
 */
export type Picture = { brightness: number; contrast: number; saturation: number };

export const PICTURE_DEFAULT: Picture = { brightness: 100, contrast: 100, saturation: 100 };
/**
 * How far each slider goes. Colour can drop all the way to 0, which is black
 * and white; brightness and contrast stop at half, past which the picture is
 * just lost.
 */
export const PICTURE_RANGE: Record<keyof Picture, { min: number; max: number }> = {
  brightness: { min: 50, max: 150 },
  contrast: { min: 50, max: 150 },
  saturation: { min: 0, max: 150 },
};

const pictureKey = (videoId: number) => `player-picture-${videoId}`;

function clampPercent(value: unknown, key: keyof Picture): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 100;
  const { min, max } = PICTURE_RANGE[key];
  return Math.min(max, Math.max(min, Math.round(n)));
}

export function isDefaultPicture(picture: Picture): boolean {
  return picture.brightness === 100 && picture.contrast === 100 && picture.saturation === 100;
}

export function readPicture(videoId: number): Picture {
  const raw = read(pictureKey(videoId));
  if (raw === null) return PICTURE_DEFAULT;
  try {
    const parsed = JSON.parse(raw) as Partial<Picture> | null;
    if (!parsed || typeof parsed !== "object") return PICTURE_DEFAULT;
    return {
      brightness: clampPercent(parsed.brightness ?? 100, "brightness"),
      contrast: clampPercent(parsed.contrast ?? 100, "contrast"),
      saturation: clampPercent(parsed.saturation ?? 100, "saturation"),
    };
  } catch {
    return PICTURE_DEFAULT;
  }
}

/** Saves a video's picture; back at the default, nothing is kept for it. */
export function writePicture(videoId: number, picture: Picture): void {
  const clean = {
    brightness: clampPercent(picture.brightness, "brightness"),
    contrast: clampPercent(picture.contrast, "contrast"),
    saturation: clampPercent(picture.saturation, "saturation"),
  };
  if (isDefaultPicture(clean)) {
    try {
      localStorage.removeItem(pictureKey(videoId));
    } catch {
      // Nothing stored to clear, or storage is off.
    }
    return;
  }
  write(pictureKey(videoId), JSON.stringify(clean));
}

/** The CSS filter for a picture, or undefined when it is the file as it is. */
export function pictureFilter(picture: Picture): string | undefined {
  if (isDefaultPicture(picture)) return undefined;
  return `brightness(${picture.brightness}%) contrast(${picture.contrast}%) saturate(${picture.saturation}%)`;
}

/**
 * The on/off switches in Settings › Look › Playback. Most are on until
 * turned off; those in OFF_BY_DEFAULT wait to be turned on. Either way the
 * choice is stored as "on" or "off".
 */
export type PlaybackSwitch = "evenVolume" | "pauseDetails" | "headphonesGuard" | "startAtAction" | "sharpen";

const SWITCH_KEYS: Record<PlaybackSwitch, string> = {
  evenVolume: "player-even-volume",
  pauseDetails: "player-pause-details",
  headphonesGuard: "player-headphones-guard",
  startAtAction: "player-start-at-action",
  sharpen: "player-sharpen",
};

/**
 * Starting at the action skips part of every video, so it's something you
 * ask for rather than something you find already happening. Sharpen changes
 * how the picture looks and works the graphics chip, so it is too.
 */
const OFF_BY_DEFAULT: ReadonlySet<PlaybackSwitch> = new Set(["startAtAction", "sharpen"]);

const switchListeners = new Set<() => void>();

export function readPlaybackSwitch(name: PlaybackSwitch): boolean {
  const stored = read(SWITCH_KEYS[name]);
  return OFF_BY_DEFAULT.has(name) ? stored === "on" : stored !== "off";
}

export function writePlaybackSwitch(name: PlaybackSwitch, on: boolean): void {
  write(SWITCH_KEYS[name], on ? "on" : "off");
  // The player and the settings page can both be on screen (the mini player
  // over Settings), so a change is told to whoever is reading it.
  switchListeners.forEach((listener) => listener());
}

function subscribeSwitches(listener: () => void): () => void {
  switchListeners.add(listener);
  // Another tab changing it arrives as a storage event.
  window.addEventListener("storage", listener);
  return () => {
    switchListeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

/** A playback switch's value, kept current as it changes. */
export function usePlaybackSwitch(name: PlaybackSwitch): boolean {
  return useSyncExternalStore(subscribeSwitches, () => readPlaybackSwitch(name));
}
