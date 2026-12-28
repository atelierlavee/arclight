// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import type { MediaCardItem } from "@/components/MediaCard";

/**
 * The taste engine (server: library/taste.ts, api/taste.ts): what it picks
 * for this profile, why, and what it has learned.
 */

export type TasteReason =
  | { kind: "muse"; name: string }
  | { kind: "tag"; name: string }
  | { kind: "studio"; name: string }
  | { kind: "picture" }
  | { kind: "like"; title: string }
  | { kind: "taste" };

export type TastePick = MediaCardItem & { reason: TasteReason };

/** Tonight's mood as picks name it; null is Any mood. */
export type MoodRef = { id: number; name: string } | null;

export type Mood = {
  id: number;
  name: string;
  tags: { id: number; name: string }[];
  /** Only videos up to this long fit it; null for no limit. */
  maxMinutes: number | null;
};

export type MoodsState = { moods: Mood[]; active: MoodRef; until: string | null };

export type TasteLearned = {
  ready: boolean;
  signals: { rated: number; os: number; fired: number; finished: number; dismissed: number };
  muses: { id: number; name: string }[];
  tags: { id: number; name: string }[];
  studios: { id: number; name: string }[];
  parts: { meaning: boolean; picture: boolean };
  /** Said while a mood was on: not for that mood only. */
  dismissed: { id: number; title: string; mood: MoodRef }[];
  resetAt: string | null;
  /** What each mood has learned from what you did while it was on. */
  moods: { id: number; name: string; learned: boolean; muses: { id: number; name: string }[]; tags: { id: number; name: string }[] }[];
};

/** One short line for why a video was picked, in the app's voice. */
export function reasonLine(reason: TasteReason): string {
  switch (reason.kind) {
    case "muse":
      return `You keep coming back to ${reason.name}`;
    case "tag":
      return `Your weakness: ${reason.name}`;
    case "studio":
      return `${reason.name} knows what you like`;
    case "picture":
      return "Like the moments you mark";
    case "like":
      return `If ${reason.title} did it for you`;
    default:
      return "Made for you";
  }
}

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) throw new Error(`Request failed: ${res.status}`);
  return res.json() as Promise<T>;
}

export async function fetchTastePicks(limit = 12): Promise<{ ready: boolean; items: TastePick[]; mood?: MoodRef }> {
  return json(await fetch(`/api/taste/picks?limit=${limit}`));
}

export async function fetchTasteSurprise(options: {
  minDuration?: number;
  maxDuration?: number;
  exclude?: number[];
}): Promise<{ ready: boolean; item: TastePick | null; mood?: MoodRef }> {
  const params = new URLSearchParams();
  if (options.minDuration !== undefined) params.set("minDuration", String(options.minDuration));
  if (options.maxDuration !== undefined) params.set("maxDuration", String(options.maxDuration));
  if (options.exclude?.length) params.set("exclude", options.exclude.join(","));
  return json(await fetch(`/api/taste/surprise?${params}`));
}

export async function fetchTasteLearned(): Promise<TasteLearned> {
  return json(await fetch("/api/taste"));
}

/** "Not for me". While a mood is on it is not for that mood only; `moodId` says which. */
export async function dismissPick(mediaItemId: number): Promise<{ moodId: number | null }> {
  const body = await json<{ moodId?: number | null }>(
    await fetch("/api/taste/dismissals", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mediaItemId }),
    }),
  );
  return { moodId: body?.moodId ?? null };
}

/**
 * Takes a "Not for me" back: the one said in `moodId` (null for the one said
 * with no mood on), or every one for that video when left out.
 */
export async function undoDismiss(mediaItemId: number, moodId?: number | null): Promise<void> {
  const which = moodId === undefined ? "" : `?mood=${moodId ?? 0}`;
  await json(await fetch(`/api/taste/dismissals/${mediaItemId}${which}`, { method: "DELETE" }));
}

export async function resetTaste(): Promise<void> {
  await json(await fetch("/api/taste/reset", { method: "POST" }));
}

// ── Moods ────────────────────────────────────────────────────────────────

/**
 * When a mood chosen now runs out: the next 6 am on this device's clock.
 * After midnight that is the same morning, so a mood picked at 1 am still
 * ends at breakfast rather than lasting a day.
 */
export function nextSixAm(now = new Date()): Date {
  const six = new Date(now);
  six.setHours(6, 0, 0, 0);
  if (six.getTime() <= now.getTime()) six.setDate(six.getDate() + 1);
  return six;
}

const JSON_HEADERS = { "Content-Type": "application/json" };

async function moodsCall(url: string, method: string, body?: unknown): Promise<MoodsState> {
  const res = await fetch(url, { method, headers: JSON_HEADERS, body: body === undefined ? undefined : JSON.stringify(body) });
  if (!res.ok) {
    const detail = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(detail?.error ?? `Request failed: ${res.status}`);
  }
  return res.json() as Promise<MoodsState>;
}

export async function fetchMoods(): Promise<MoodsState> {
  return json(await fetch("/api/taste/moods"));
}

/** Chooses tonight's mood until the next 6 am, or Any mood with null. */
export function setMood(moodId: number | null, until = nextSixAm()): Promise<MoodsState> {
  return moodsCall("/api/taste/mood", "PUT", { moodId, until: until.toISOString() });
}

export type MoodFields = { name?: string; tagIds?: number[]; maxMinutes?: number | null; position?: number };

export function createMood(fields: MoodFields & { name: string }): Promise<MoodsState & { id: number }> {
  return moodsCall("/api/taste/moods", "POST", fields) as Promise<MoodsState & { id: number }>;
}

export function updateMood(id: number, fields: MoodFields): Promise<MoodsState> {
  return moodsCall(`/api/taste/moods/${id}`, "PATCH", fields);
}

export function deleteMood(id: number): Promise<MoodsState> {
  return moodsCall(`/api/taste/moods/${id}`, "DELETE");
}
