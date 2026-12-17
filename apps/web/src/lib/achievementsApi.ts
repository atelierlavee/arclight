// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

/** When each badge was first unlocked; see `api/achievements.ts`. */
export type AchievementRecord = { unlocked: Record<string, string>; seeded: boolean };

export async function fetchAchievements(): Promise<AchievementRecord> {
  const res = await fetch("/api/achievements");
  if (!res.ok) throw new Error(`Failed to load trophies: ${res.status}`);
  return res.json();
}

/**
 * `tiers` says which are bronze (1), silver (2) or gold (3), for ranks and
 * seasons: the server only ever sees ids, and a gold trophy is worth more sin.
 */
export async function unlockAchievements(ids: string[], tiers: Record<string, number> = {}): Promise<AchievementRecord> {
  const res = await fetch("/api/achievements/unlock", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ids, tiers }),
  });
  if (!res.ok) throw new Error(`Failed to save trophies: ${res.status}`);
  return res.json();
}
