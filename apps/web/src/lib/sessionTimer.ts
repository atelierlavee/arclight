// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useSyncExternalStore } from "react";
import { localDay } from "./insights";
import { pkey } from "./profileStorage";

/**
 * The session timer: how long you meant to stay, and how long you've been.
 *
 * It asks on opening the app, counts only while the app is really in use (a
 * video playing, or a key or mouse touched in the last minute), and says when
 * the time is up. A nudge, not a lock: nothing here stops anyone going on.
 *
 * Kept in localStorage per profile, so a reload or the lock screen doesn't
 * lose it. Two tabs share it without counting twice: each adds only the time
 * since either last did.
 */

/** Away this long, and coming back is a new session: the old timer goes and it asks again. */
export const AWAY_MS = 30 * 60_000;
/** Untouched this long, with nothing playing, isn't using the app. */
export const IDLE_MS = 60_000;
/** The heads-up before the end. */
export const WARN_MS = 2 * 60_000;
/** The most one tick adds, so a sleeping Mac or a stalled page never counts. */
const MAX_STEP_MS = 2_000;
const MAX_MINUTES = 600;

export const MINUTE_CHOICES = [15, 30, 60] as const;
export const EXTRA_MINUTES = 5;

export type Session = {
  /** The time chosen, extensions included; null for no limit. */
  limitMs: number | null;
  usedMs: number;
  /** "How long today?" is waiting for an answer. */
  asking: boolean;
  /** The heads-up has been given. */
  warned: boolean;
  /** More time was taken after it ran out. */
  extended: boolean;
  /** When the app was last in use. */
  at: number;
  /** The local day the two totals below are for. */
  day: string;
  watchedMs: number;
  browsedMs: number;
};

const KEY = "session-timer";
const ASK_KEY = "session-timer-ask";

const listeners = new Set<() => void>();

function parse(raw: string | null): Session | null {
  if (raw === null) return null;
  try {
    const value = JSON.parse(raw) as Partial<Session> | null;
    if (!value || typeof value !== "object" || typeof value.at !== "number") return null;
    const ms = (n: unknown) => (typeof n === "number" && Number.isFinite(n) && n > 0 ? n : 0);
    return {
      limitMs: ms(value.limitMs) || null,
      usedMs: ms(value.usedMs),
      asking: value.asking === true,
      warned: value.warned === true,
      extended: value.extended === true,
      at: value.at,
      day: typeof value.day === "string" ? value.day : "",
      watchedMs: ms(value.watchedMs),
      browsedMs: ms(value.browsedMs),
    };
  } catch {
    return null;
  }
}

// The same object until what's stored changes, as useSyncExternalStore needs.
let cache: { key: string; raw: string | null; session: Session | null } | null = null;

export function readSession(): Session | null {
  const key = pkey(KEY);
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(key);
  } catch {
    // Storage blocked: there is no timer.
  }
  if (!cache || cache.key !== key || cache.raw !== raw) cache = { key, raw, session: parse(raw) };
  return cache.session;
}

function save(session: Session): void {
  try {
    localStorage.setItem(pkey(KEY), JSON.stringify(session));
  } catch {
    return;
  }
  listeners.forEach((listener) => listener());
}

function change(patch: Partial<Session>): void {
  const session = readSession();
  if (session) save({ ...session, ...patch });
}

export function readAsks(): boolean {
  try {
    return localStorage.getItem(pkey(ASK_KEY)) !== "off";
  } catch {
    return false;
  }
}

export function writeAsks(on: boolean): void {
  try {
    localStorage.setItem(pkey(ASK_KEY), on ? "on" : "off");
  } catch {
    // Not kept; it goes on asking.
  }
  listeners.forEach((listener) => listener());
}

/** Time left, never below zero; null without a limit. */
export function leftMs(session: Session | null): number | null {
  return session?.limitMs ? Math.max(0, session.limitMs - session.usedMs) : null;
}

export const isTimeUp = (session: Session | null): boolean => leftMs(session) === 0;

/**
 * A moment passing, once a second. `watching` is a video playing, `active`
 * someone at the controls; neither, and no time goes by.
 */
export function tick(now: number, { watching, active }: { watching: boolean; active: boolean }): void {
  const before = readSession();
  const gap = before ? now - before.at : Infinity;
  // A clock set back would otherwise leave it waiting for the old time to come round.
  const away = gap > AWAY_MS || gap < -MAX_STEP_MS;

  if (!watching && !active) {
    // Left mid-session: it's over, and the menu bar shouldn't go on showing it.
    if (before && away && before.limitMs !== null) save({ ...before, limitMs: null, usedMs: 0 });
    return;
  }

  const day = localDay(new Date(now));
  const totals =
    before?.day === day ? { watchedMs: before.watchedMs, browsedMs: before.browsedMs } : { watchedMs: 0, browsedMs: 0 };
  if (!before || away) {
    save({ limitMs: null, usedMs: 0, asking: readAsks(), warned: false, extended: false, at: now, day, ...totals });
    return;
  }
  // Out of time and not answered yet: nothing is being used.
  const step = isTimeUp(before) ? 0 : Math.min(Math.max(0, gap), MAX_STEP_MS);
  save({
    ...before,
    at: now,
    day,
    usedMs: before.usedMs + step,
    watchedMs: totals.watchedMs + (watching ? step : 0),
    browsedMs: totals.browsedMs + (watching ? 0 : step),
  });
}

/** Starts afresh with this many minutes, or null for no limit. */
export function startSession(minutes: number | null): void {
  const limitMs = minutes === null ? null : Math.min(MAX_MINUTES, Math.max(1, Math.round(minutes))) * 60_000;
  change({ limitMs, usedMs: 0, asking: false, warned: false, extended: false });
}

/** More time. Taken once it has run out, it no longer counts as stopping on time. */
export function addMinutes(minutes: number): void {
  const session = readSession();
  if (!session?.limitMs) return;
  const up = isTimeUp(session);
  save({
    ...session,
    limitMs: (up ? session.usedMs : session.limitMs) + minutes * 60_000,
    warned: false,
    extended: session.extended || up,
  });
}

export function endSession(): void {
  change({ limitMs: null, usedMs: 0, warned: false, extended: false });
}

export function markWarned(): void {
  change({ warned: true });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

export const useSession = (): Session | null => useSyncExternalStore(subscribe, readSession);
export const useAsks = (): boolean => useSyncExternalStore(subscribe, readAsks);

/** Whole minutes left, rounded up, so it only reads 0 once it's over; null without a limit. */
export function useMinutesLeft(): number | null {
  return useSyncExternalStore(subscribe, () => {
    const left = leftMs(readSession());
    return left === null ? null : Math.ceil(left / 60_000);
  });
}

/**
 * Whether a video is being watched. Muted loops are hover previews, which
 * play by themselves; a muted video counts only where it can be seen.
 */
export function videoPlaying(): boolean {
  return Array.from(document.querySelectorAll("video")).some(
    (video) => !video.paused && !video.ended && !(video.muted && (video.loop || document.hidden)),
  );
}

/** The server's thanks for stopping on time: the Sin earned, 0 if today's was already paid. */
export async function claimStoppedOnTime(): Promise<number> {
  try {
    const res = await fetch("/api/progress/stopped-on-time", { method: "POST" });
    return res.ok ? ((await res.json()) as { points: number }).points : 0;
  } catch {
    return 0;
  }
}
