// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { startLeanBack } from "./leanBack";
import { shuffled } from "./shuffle";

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
  return { order: shuffled(Object.keys(clips).map(Number)), clips };
}

/** Starts the player on a planned best-bits session. */
export function startBestBits(clips: Record<number, { start: number; end: number }[]>): void {
  startLeanBack({ clips });
}

/**
 * Plays the whole library's best bits, hands-free: the first video at once,
 * the rest queued. False when there is nothing to play yet.
 */
export async function playAllBestBits(queue: {
  add: (item: { id: number; title: string; thumbnailFile: string | null; durationSeconds: number | null }) => void;
  clear: () => void;
}): Promise<boolean> {
  const bits = await fetchBestBits();
  const videos = new Map(bits.map((bit) => [bit.itemId, bit]));
  const { order, clips } = planBestBits(bits);
  if (order.length === 0) return false;
  queue.clear();
  for (const id of order.slice(1)) {
    const bit = videos.get(id)!;
    queue.add({ id, title: bit.title, thumbnailFile: bit.thumbnailFile, durationSeconds: bit.durationSeconds });
  }
  startBestBits(clips);
  window.dispatchEvent(new CustomEvent("media-server:play-item", { detail: order[0] }));
  return true;
}
