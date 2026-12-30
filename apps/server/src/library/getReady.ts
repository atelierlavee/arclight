// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { visualSearchEnabled } from "../ai/clip.js";
import { imageProgress, runImagePass, type Progress } from "../ai/imageQueue.js";
import { logoProgress, runLogoPass } from "./logoDetect.js";
import { runReadingPass, soundProgress } from "./sceneReading.js";

/**
 * Getting the library ready: everything the app reads from the files
 * themselves so its features work on them, one job after another.
 *
 * 1. The visual index (ai/imageQueue.ts): visual search, More like this
 *    moment, Find in video, position chapters. Only with local AI.
 * 2. Scene reading (sceneReading.ts): chapters, Skip to the action, and each
 *    video's sound for Even volume.
 * 3. Logo detection (logoDetect.ts): Hide logo.
 *
 * Starts as soon as a scan ends, so Sync library sets it off, and also after
 * boot, after changes, and now and then. Each job stops when something more
 * important needs the machine (ai/busy.ts) and keeps what it finished, so a
 * round that was stopped is simply started again a minute later.
 *
 * readyProgress() is what the top bar and Settings show. On the Mac app the
 * server also tells the app whether it is under way, so quitting can ask
 * first (desktop/src/main.ts).
 */

/** The first round waits this long after boot, so starting up stays quick. */
const BOOT_DELAY_MS = 2 * 60_000;
/** After a change through the API, look this much later. */
const CHANGE_DELAY_MS = 2 * 60_000;
/** When the machine was needed, try again after this. */
const RETRY_MS = 60_000;
/** Catches what nothing announced, such as a drive plugged back in. */
const SAFETY_INTERVAL_MS = 20 * 60_000;
/** The counts are asked for every few seconds while something is under way. */
const PROGRESS_FRESH_MS = 4_000;

export type ReadyStep = Progress & { key: "photos" | "videos" | "sound" | "logos" };
export type ReadyProgress = {
  steps: ReadyStep[];
  done: number;
  total: number;
  /** A round is working through what's left now. */
  working: boolean;
  /** Why it stopped for the moment, when it did ("a video is playing"). */
  paused: string | null;
};

let enabled = false;
let running: Promise<void> | null = null;
let again = false;
let paused: string | null = null;
let timer: { at: number; handle: NodeJS.Timeout } | null = null;

/** Turned on at boot. Off in tests, which would otherwise run ffmpeg on stub files long after they end. */
export function enableGetReady(): void {
  enabled = true;
  later(BOOT_DELAY_MS);
  setInterval(getReady, SAFETY_INTERVAL_MS).unref();
}

/** Asks for a round a little later, folding a burst of changes into one. */
export function scheduleGetReady(): void {
  if (enabled) later(CHANGE_DELAY_MS);
}

/** Never puts off a round already due sooner: someone clicking around would keep it waiting for ever. */
function later(ms: number): void {
  const at = Date.now() + ms;
  if (timer && timer.at <= at) return;
  if (timer) clearTimeout(timer.handle);
  const handle = setTimeout(() => {
    timer = null;
    getReady();
  }, ms);
  handle.unref();
  timer = { at, handle };
}

/** Starts a round now; one already working looks again when it ends. */
export function getReady(): void {
  if (!enabled) return;
  if (running) {
    again = true;
    return;
  }
  running = (async () => {
    paused = null;
    void report();
    do {
      again = false;
      paused = await runRound();
    } while (again && !paused);
    if (paused) later(RETRY_MS);
  })().finally(() => {
    running = null;
    void report();
  });
}

/** Every job once, in order. Why it stopped, or null when it got to the end. Exported for tests. */
export async function runRound(): Promise<string | null> {
  const jobs: [string, () => Promise<{ stoppedBecause: string | null }>][] = [
    ...(visualSearchEnabled() ? [["visual index", runImagePass] as [string, typeof runImagePass]] : []),
    ["scene reading", runReadingPass],
    ["logo detection", runLogoPass],
  ];
  for (const [name, run] of jobs) {
    try {
      const { stoppedBecause } = await run();
      if (stoppedBecause) return stoppedBecause;
    } catch (err) {
      // One job failing (no model downloaded yet, say) doesn't hold up the others.
      console.warn(`getting ready: ${name} failed:`, err instanceof Error ? err.message : err);
    }
  }
  return null;
}

let counted: { at: number; steps: Promise<ReadyStep[]> } | null = null;

async function countSteps(): Promise<ReadyStep[]> {
  const [images, sound, logos] = await Promise.all([
    visualSearchEnabled() ? imageProgress() : null,
    soundProgress(),
    logoProgress(),
  ]);
  const steps: ReadyStep[] = [
    ...(images ? [{ key: "photos" as const, ...images.photos }, { key: "videos" as const, ...images.videos }] : []),
    { key: "sound", ...sound },
    { key: "logos", ...logos },
  ];
  return steps.filter((step) => step.total > 0);
}

export async function readyProgress(): Promise<ReadyProgress> {
  if (!counted || Date.now() - counted.at > PROGRESS_FRESH_MS) {
    const steps = countSteps();
    counted = { at: Date.now(), steps };
    // A failed count is tried again rather than kept.
    steps.catch(() => (counted = null));
  }
  const steps = await counted.steps;
  const sum = (of: "done" | "total") => steps.reduce((n, step) => n + step[of], 0);
  const left = sum("total") - sum("done");
  return {
    steps,
    done: sum("done"),
    total: sum("total"),
    working: running !== null && left > 0,
    paused: running === null && left > 0 ? paused : null,
  };
}

/** Tells the Mac app whether quitting now would interrupt anything. */
async function report(): Promise<void> {
  if (process.env.REPORT_READY !== "1" || !process.send) return;
  counted = null;
  const active = await readyProgress().then(
    (p) => p.working || p.paused !== null,
    () => false,
  );
  process.send({ type: "ready", active });
}

/** For tests. */
export function resetGetReadyForTest(): void {
  counted = null;
  paused = null;
}
