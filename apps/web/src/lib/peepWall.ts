// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

/** Tiles on the wall for a screen this wide: a phone gets fewer, smaller keyholes. */
export function peepTileCount(width: number): { columns: number; rows: number } {
  if (width < 640) return { columns: 2, rows: 4 };
  if (width < 1024) return { columns: 3, rows: 3 };
  return { columns: 4, rows: 3 };
}

/**
 * The next swap on the wall: which tile changes, and to what.
 *
 * Picks a tile other than the one changed last, so the motion wanders across
 * the wall instead of flickering in one spot, and a video that isn't already
 * showing. Null when the pool has nothing left that isn't on screen.
 */
export function nextSwap(
  slots: number[],
  pool: number[],
  lastSlot: number | null,
  random: () => number = Math.random,
): { slot: number; id: number } | null {
  if (slots.length === 0) return null;
  const showing = new Set(slots);
  const fresh = pool.filter((id) => !showing.has(id));
  if (fresh.length === 0) return null;
  const candidates = slots.map((_, i) => i).filter((i) => i !== lastSlot || slots.length === 1);
  const slot = candidates[Math.floor(random() * candidates.length)];
  const id = fresh[Math.floor(random() * fresh.length)];
  return { slot, id };
}

/** The first `count` distinct ids, for the wall's opening layout. */
export function initialSlots(pool: number[], count: number): number[] {
  return [...new Set(pool)].slice(0, count);
}
