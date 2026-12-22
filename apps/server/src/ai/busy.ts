// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/**
 * Whether background AI work should wait: something more important is
 * using the machine. The visual-search index (ai/imageQueue.ts) checks this
 * between items, so on an 8 GB Mac it never competes with a video, a chat
 * answer, or the person using the computer.
 *
 * - Playback: the stream and transcode routes call notePlayback() on every
 *   request a playing video makes, so "playing" is "asked for bytes lately".
 * - Ask: counted while an answer is being worked out.
 * - The Mac itself (macOS only): on battery, or used in the last few
 *   minutes. Read from pmset and ioreg, both always present on macOS; if
 *   either fails, that check is skipped rather than blocking for ever.
 */

/** A video counts as playing this long after its last request. */
const PLAYBACK_QUIET_MS = 90_000;
/** The Mac counts as in use this long after the last key or mouse movement. */
const MAC_IDLE_MS = 3 * 60_000;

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
  if (process.platform === "darwin" && process.env.VISUAL_INDEX_ANYTIME !== "1") {
    if (await onBattery()) return "the Mac is on battery";
    const idle = await macIdleMs();
    if (idle !== null && idle < MAC_IDLE_MS) return "the Mac is in use";
  }
  return null;
}

async function onBattery(): Promise<boolean> {
  try {
    const { stdout } = await execFileAsync("pmset", ["-g", "batt"], { timeout: 5_000 });
    return stdout.includes("'Battery Power'");
  } catch {
    return false;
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
