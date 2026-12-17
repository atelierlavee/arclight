// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useState, useSyncExternalStore } from "react";
import { pkey } from "./profileStorage";
import { useDisguise } from "./disguise";
import { useLightTheme } from "./appearance";

/**
 * Night shift: after midnight the app goes darker and redder, the copy gets
 * bolder, and Home leads with its most intense picks.
 *
 * Its own small store rather than a field on Appearance: it is one
 * preference with its own clock, and keeping it out of the appearance object
 * means the panel's Reset and the per-page overrides don't have to know
 * about it. Per profile, like the theme, because the person who wants their
 * library to turn red at 2 a.m. may not be the only one using it.
 */

export type NightShiftMode = "auto" | "always" | "off";

export const NIGHT_SHIFT_MODES: { value: NightShiftMode; label: string; hint: string }[] = [
  { value: "auto", label: "After midnight", hint: "From 00:00 to 05:00, your time." },
  { value: "always", label: "Always", hint: "Every hour is the late hour." },
  { value: "off", label: "Off", hint: "The usual look, all night." },
];

const STORAGE_KEY = "night-shift";
/** Night shift's hours, local time: from midnight until this hour. */
export const NIGHT_ENDS_AT_HOUR = 5;

const listeners = new Set<() => void>();

export function readNightShiftMode(): NightShiftMode {
  try {
    const stored = localStorage.getItem(pkey(STORAGE_KEY));
    return NIGHT_SHIFT_MODES.some((mode) => mode.value === stored) ? (stored as NightShiftMode) : "auto";
  } catch {
    return "auto";
  }
}

export function setNightShiftMode(mode: NightShiftMode): void {
  try {
    localStorage.setItem(pkey(STORAGE_KEY), mode);
  } catch {
    // Not remembered, but still applied for this visit.
  }
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // Another tab changing it.
  const onStorage = () => listener();
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function useNightShiftMode(): NightShiftMode {
  return useSyncExternalStore(subscribe, readNightShiftMode, () => "auto" as NightShiftMode);
}

/** Whether `date` falls in the night window. */
export function isNightHour(date: Date): boolean {
  return date.getHours() < NIGHT_ENDS_AT_HOUR;
}

/** Whether night shift should be showing for `mode` at `now`. */
export function nightShiftActive(mode: NightShiftMode, now: Date): boolean {
  return mode === "always" || (mode === "auto" && isNightHour(now));
}

/**
 * Whether night shift is on right now. Re-checked every minute, so the
 * window opening at midnight and closing at five takes effect without a
 * reload.
 *
 * Never under a disguise: the point of one is that the app looks like
 * something else, and a red-black page at 2 a.m. is not that. Never in the
 * light theme either — its colours are tuned for white, and a red night
 * palette over it would fight every one of them.
 */
export function useNightShift(): boolean {
  const mode = useNightShiftMode();
  const disguise = useDisguise();
  const light = useLightTheme();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (mode !== "auto") return;
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, [mode]);
  return disguise.id === "none" && !light && nightShiftActive(mode, now);
}

// How many mounted app shells want the attribute. Pages each render their
// own shell, so between two pages there is a moment with none mounted; the
// attribute is only dropped if nothing has claimed it again by then.
let claims = 0;

/**
 * Puts `data-night-shift` on <html> while the app is on screen and night
 * shift is on, so the palette in index.css reaches portals and modals too.
 * Called from the app shell only — the decoy cover app and the sign-in
 * screens never mount it, so they never turn red.
 */
export function useNightShiftRoot(): boolean {
  const active = useNightShift();
  useEffect(() => {
    if (!active) return;
    claims += 1;
    document.documentElement.setAttribute("data-night-shift", "true");
    return () => {
      claims -= 1;
      setTimeout(() => {
        if (claims === 0) document.documentElement.removeAttribute("data-night-shift");
      }, 0);
    };
  }, [active]);
  return active;
}

/** The default categories with the most heat, which night shift puts first. */
const INTENSE_KINDS = new Set(["hardcore", "raw"]);

/**
 * Words in a tag name that mark it as one of the intense moods. Matched as
 * whole words, case-insensitively, so "Rough Sex" counts and "Thorough"
 * doesn't.
 */
const INTENSE_TAG_WORDS = [
  "hardcore",
  "rough",
  "anal",
  "gangbang",
  "deepthroat",
  "deep throat",
  "bdsm",
  "bondage",
  "domination",
  "choking",
  "gagging",
  "spanking",
  "squirting",
  "creampie",
  "facial",
  "threesome",
  "orgy",
  "double penetration",
  "raw",
];
const INTENSE_TAG = new RegExp(`\\b(${INTENSE_TAG_WORDS.join("|")})\\b`, "i");

export function isIntenseTag(name: string): boolean {
  return INTENSE_TAG.test(name);
}

/** Intense items first, keeping each group's own order. */
export function intenseItemsFirst<T>(items: T[]): T[] {
  const intense = (item: T) => INTENSE_KINDS.has(String((item as { kind?: unknown }).kind ?? ""));
  return [...items.filter(intense), ...items.filter((item) => !intense(item))];
}

/**
 * The moods to offer at night: the intense tags first (biggest first), then
 * the rest by size, `limit` in all. Reaches past the usual top few, so a
 * library whose biggest tags are tame still leads with something darker.
 */
export function nightMoods<T extends { name: string; itemCount?: number }>(tags: T[], limit: number): T[] {
  const sized = tags.filter((tag) => (tag.itemCount ?? 0) > 0).sort((a, b) => (b.itemCount ?? 0) - (a.itemCount ?? 0));
  return [...sized.filter((tag) => isIntenseTag(tag.name)), ...sized.filter((tag) => !isIntenseTag(tag.name))].slice(
    0,
    limit,
  );
}

/** "It's 2 a.m." inside the night window, "It's late." outside it (night shift set to Always). */
export function lateHourLine(now: Date = new Date()): string {
  if (!isNightHour(now)) return "It’s late.";
  const hour = now.getHours();
  return `It’s ${hour === 0 ? 12 : hour} a.m.`;
}
