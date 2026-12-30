// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/**
 * Whether background AI work should wait: something more important is
 * using the machine. The visual-search index (ai/imageQueue.ts) checks this
 * between items, so on an 8 GB Mac it never competes with a video or a chat
 * answer.
 *
 * - Playback: the stream and transcode routes call notePlayback() on every
 *   request a playing video makes, so "playing" is "asked for bytes lately".
 * - Ask: counted while an answer is being worked out.
 * - A Mac low on battery (macOS only).
 *
 * A Mac in use or on battery doesn't stop the work, only slows it: waiting
 * for an idle, plugged-in laptop meant a library was never finished. Between
 * pieces of work, easeOff() rests for as long as the piece took. Read from
 * pmset and ioreg, both always present on macOS; if either fails, that check
 * is skipped rather than blocking for ever.
 */

/** A video counts as playing this long after its last request. */
const PLAYBACK_QUIET_MS = 90_000;
/** The Mac counts as in use this long after the last key or mouse movement. */
const MAC_IDLE_MS = 3 * 60_000;
/** On battery and below this many percent, background work waits. */
const LOW_BATTERY = 20;
/** The longest single rest, so one slow piece doesn't stall the rest. */
const MAX_REST_MS = 10_000;
/** How long one look at the Mac's battery and input is good for. */
const MAC_STATE_MS = 10_000;

let lastPlayback = 0;
let asking = 0;

export function notePlayback(): void {
  lastPlayback = Date.now();
}

export function beginAsk(): void {
  asking++;
}

export function endAsk(): void {
  asking = Math.max(0, asking - 1);
}

/** Why background work should wait, or null when it can go ahead. */
export async function busyReason(): Promise<string | null> {
  if (Date.now() - lastPlayback < PLAYBACK_QUIET_MS) return "a video is playing";
  if (asking > 0) return "Ask is answering";
  const mac = await macState();
  return mac && lowBattery(mac) ? "the battery is low" : null;
}

/**
 * Rests after a piece of background work that took `workedMs`, when the Mac
 * is in use or on battery, so the work takes about half the machine's time
 * at most. Returns at once otherwise.
 */
export async function easeOff(workedMs: number): Promise<void> {
  const mac = await macState();
  const rest = mac ? restFor(workedMs, mac) : 0;
  if (rest > 0) await new Promise((resolve) => setTimeout(resolve, rest));
}

export type MacState = {
  onBattery: boolean;
  /** Null when there is no battery, or it can't be read. */
  percent: number | null;
  /** Since the last key or mouse movement; null when it can't be read. */
  idleMs: number | null;
};

export function lowBattery(mac: MacState): boolean {
  return mac.onBattery && mac.percent !== null && mac.percent < LOW_BATTERY;
}

export function restFor(workedMs: number, mac: MacState): number {
  const inUse = mac.idleMs !== null && mac.idleMs < MAC_IDLE_MS;
  return inUse || mac.onBattery ? Math.min(workedMs, MAX_REST_MS) : 0;
}

/** What `pmset -g batt` says: the power source, then each battery's charge. */
export function parseBattery(output: string): Pick<MacState, "onBattery" | "percent"> {
  const percent = /(\d+)%/.exec(output);
  return { onBattery: output.includes("'Battery Power'"), percent: percent ? Number(percent[1]) : null };
}

let seen: { at: number; state: Promise<MacState> } | null = null;

/** The Mac's power and input, looked up at most every few seconds; null elsewhere. */
async function macState(): Promise<MacState | null> {
  if (process.platform !== "darwin" || process.env.VISUAL_INDEX_ANYTIME === "1") return null;
  if (!seen || Date.now() - seen.at > MAC_STATE_MS) {
    seen = {
      at: Date.now(),
      state: Promise.all([battery(), macIdleMs()]).then(([power, idleMs]) => ({ ...power, idleMs })),
    };
  }
  return seen.state;
}

async function battery(): Promise<Pick<MacState, "onBattery" | "percent">> {
  try {
    const { stdout } = await execFileAsync("pmset", ["-g", "batt"], { timeout: 5_000 });
    return parseBattery(stdout);
  } catch {
    return { onBattery: false, percent: null };
  }
}

/** Milliseconds since the last keyboard or mouse input, from the HID system. */
async function macIdleMs(): Promise<number | null> {
  try {
    const { stdout } = await execFileAsync("ioreg", ["-c", "IOHIDSystem", "-d", "4"], {
      timeout: 5_000,
      maxBuffer: 4 * 1024 * 1024,
    });
    const match = /"HIDIdleTime"\s*=\s*(\d+)/.exec(stdout);
    return match ? Number(match[1]) / 1e6 : null;
  } catch {
    return null;
  }
}

/** For tests. */
export function resetBusyForTest(): void {
  lastPlayback = 0;
  asking = 0;
}
