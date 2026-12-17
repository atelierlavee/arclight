// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { startLeanBack } from "./leanBack";

/** One stretch worth watching again, from GET /api/best-bits. */
export type BestBit = {
  itemId: number;
  title: string;
  thumbnailFile: string | null;
  durationSeconds: number | null;
  startSeconds: number;
  endSeconds: number;
  source: "chapter" | "fire" | "replayed";
  label: string | null;
};

export async function fetchBestBits(): Promise<BestBit[]> {
  const res = await fetch("/api/best-bits");
  if (!res.ok) throw new Error(`Could not load best bits: ${res.status}`);
  return ((await res.json()) as { clips: BestBit[] }).clips;
}

/** A fair shuffle (Fisher–Yates). */
function shuffle<T>(items: T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Plans a best-bits session: the videos in a shuffled order, each with its
 * clips in playback order. `within`, when given, keeps only those videos (the
 * page's own list: a studio, a performer, a filtered view).
 */
export function planBestBits(
  bits: BestBit[],
  within?: Set<number>,
): { order: number[]; clips: Record<number, { start: number; end: number }[]> } {
  const clips: Record<number, { start: number; end: number }[]> = {};
  for (const bit of bits) {
    if (within && !within.has(bit.itemId)) continue;
    (clips[bit.itemId] ??= []).push({ start: bit.startSeconds, end: bit.endSeconds });
  }
  for (const list of Object.values(clips)) list.sort((a, b) => a.start - b.start);
  return { order: shuffle(Object.keys(clips).map(Number)), clips };
}

/** Starts the lean-back player on a planned best-bits session. */
export function startBestBits(clips: Record<number, { start: number; end: number }[]>): void {
  startLeanBack({ clipSeconds: null, clips });
}
