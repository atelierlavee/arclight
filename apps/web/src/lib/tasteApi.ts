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

export type TasteLearned = {
  ready: boolean;
  signals: { rated: number; os: number; fired: number; finished: number; dismissed: number };
  muses: { id: number; name: string }[];
  tags: { id: number; name: string }[];
  studios: { id: number; name: string }[];
  parts: { meaning: boolean; picture: boolean };
  dismissed: { id: number; title: string }[];
  resetAt: string | null;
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

export async function fetchTastePicks(limit = 12): Promise<{ ready: boolean; items: TastePick[] }> {
  return json(await fetch(`/api/taste/picks?limit=${limit}`));
}

export async function fetchTasteSurprise(options: {
  minDuration?: number;
  maxDuration?: number;
  exclude?: number[];
}): Promise<{ ready: boolean; item: TastePick | null }> {
  const params = new URLSearchParams();
  if (options.minDuration !== undefined) params.set("minDuration", String(options.minDuration));
  if (options.maxDuration !== undefined) params.set("maxDuration", String(options.maxDuration));
  if (options.exclude?.length) params.set("exclude", options.exclude.join(","));
  return json(await fetch(`/api/taste/surprise?${params}`));
}

export async function fetchTasteLearned(): Promise<TasteLearned> {
  return json(await fetch("/api/taste"));
}

export async function dismissPick(mediaItemId: number): Promise<void> {
  await json(
    await fetch("/api/taste/dismissals", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mediaItemId }),
    }),
  );
}

export async function undoDismiss(mediaItemId: number): Promise<void> {
  await json(await fetch(`/api/taste/dismissals/${mediaItemId}`, { method: "DELETE" }));
}

export async function resetTaste(): Promise<void> {
  await json(await fetch("/api/taste/reset", { method: "POST" }));
}
