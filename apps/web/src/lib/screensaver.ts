// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

/**
 * Which posters the screensaver draws from. "Favourites" is 4★ and up: a
 * heart on a video is five stars, so a separate "Top rated" picked almost
 * the same posters and was folded into it.
 */
export type ScreensaverSource = "all" | "favourites" | "unwatched";

export const SCREENSAVER_SOURCES: { value: ScreensaverSource; label: string }[] = [
  { value: "all", label: "Everything" },
  { value: "favourites", label: "Favourites" },
  { value: "unwatched", label: "Unwatched" },
];

/** A saved choice as it is now: the old "Top rated" reads as Favourites. */
export function readScreensaverSource(value: unknown): ScreensaverSource | undefined {
  if (value === "topRated") return "favourites";
  return SCREENSAVER_SOURCES.find((option) => option.value === value)?.value;
}

/** Asks the screensaver (components/Screensaver.tsx) to start now: Settings' Preview button. */
export const SCREENSAVER_START_EVENT = "arc:screensaver-start";
export function startScreensaver(): void {
  window.dispatchEvent(new Event(SCREENSAVER_START_EVENT));
}
