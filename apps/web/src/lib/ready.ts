// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

/**
 * Getting the library ready: how far the server has got with everything it
 * reads from the videos themselves (server library/getReady.ts). It comes
 * with the latest scan, since a scan is what sets it off.
 */
export type ReadyStep = { key: "photos" | "videos" | "sound" | "logos"; done: number; total: number };
export type Ready = {
  steps: ReadyStep[];
  done: number;
  total: number;
  working: boolean;
  /** Why it stopped for the moment ("a video is playing"), or null. */
  paused: string | null;
};

const STEP_NAMES: Record<ReadyStep["key"], string> = {
  photos: "Looking at photos",
  videos: "Looking at videos",
  sound: "Listening to videos",
  logos: "Finding watermarks",
};

/** Under way, or only stopped for the moment. */
export function readyActive(ready: Ready | undefined): ready is Ready {
  return Boolean(ready && (ready.working || ready.paused));
}

/** The share done, in whole percent. Rounded down: 100 only once nothing is left. */
export function readyPercent(ready: Ready): number {
  return ready.total ? Math.floor((ready.done / ready.total) * 100) : 100;
}

/** The step it is on: "Looking at videos · 420 of 600". The steps run in order. */
export function readyStepLine(ready: Ready): string | null {
  const step = ready.steps.find((entry) => entry.done < entry.total);
  return step ? `${STEP_NAMES[step.key]} · ${step.done.toLocaleString()} of ${step.total.toLocaleString()}` : null;
}
