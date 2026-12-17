// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useQuery } from "@tanstack/react-query";
import { qk } from "./queryKeys";

/** Ranks and seasons; see apps/server/src/library/sin.ts for the rules. */

export type RewardKind = "finish" | "ring" | "flair";

export type Reward = {
  id: string;
  kind: RewardKind;
  name: string;
  level: number;
  description: string;
  unlockedAt: string | null;
};

export type Challenge = {
  id: string;
  title: string;
  description: string;
  goal: number;
  progress: number;
  unit: "count" | "minutes";
  done: boolean;
};

export type Progress = {
  hidden: false;
  sin: number;
  rank: { index: number; name: string; min: number; next: { name: string; min: number } | null };
  season: {
    key: string;
    number: number;
    name: string;
    start: string;
    end: string;
    sin: number;
    level: number;
    levelSin: number;
    perLevel: number;
    maxLevel: number;
  };
  challenges: Challenge[];
  rewards: Reward[];
  finish: string | null;
  flair: string | null;
  history: { key: string; number: number; name: string; level: number }[];
  announcements: {
    reveal: { rank: string } | null;
    rankUp: { rank: string } | null;
    levelUp: { level: number } | null;
    unlocks: string[];
  };
};

/** A decoy session gets this and nothing else. */
export type HiddenProgress = { hidden: true };

export async function fetchProgress(): Promise<Progress | HiddenProgress> {
  const res = await fetch("/api/progress");
  if (!res.ok) throw new Error(`Failed to load progress: ${res.status}`);
  return res.json();
}

export async function acknowledgeProgress(): Promise<void> {
  const res = await fetch("/api/progress/ack", { method: "POST" });
  if (!res.ok) throw new Error(`Failed to save progress: ${res.status}`);
}

export async function chooseFinish(finish: string | null): Promise<void> {
  const res = await fetch("/api/progress/finish", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ finish }),
  });
  if (!res.ok) throw new Error(`Failed to choose finish: ${res.status}`);
}

/**
 * The profile's progress. A minute's staleness is fine — sin moves slowly —
 * and refetching on focus picks up what was watched in another tab.
 */
export function useProgress() {
  return useQuery({ queryKey: qk.progress, queryFn: fetchProgress, staleTime: 60_000 });
}

export function isProgress(value: Progress | HiddenProgress | undefined): value is Progress {
  return !!value && value.hidden === false;
}

/** 0–1 through the current level; full at the top level. */
export function levelFraction(progress: Progress): number {
  const { level, maxLevel, levelSin, perLevel } = progress.season;
  return level >= maxLevel ? 1 : Math.min(1, levelSin / perLevel);
}

/** 0–1 from this rank to the next; full at the last rank. */
export function rankFraction(progress: Progress): number {
  const { rank } = progress;
  if (!rank.next) return 1;
  return Math.min(1, Math.max(0, (progress.sin - rank.min) / (rank.next.min - rank.min)));
}

/** The swatch a finish shows as; the real colours live in index.css. */
const FINISH_SWATCH: Record<string, string> = {
  "finish-oxblood": "oklch(0.52 0.17 22)",
  "finish-neon-rose": "oklch(0.72 0.29 355)",
  "finish-molten-gold": "oklch(0.83 0.17 85)",
  "finish-absinthe": "oklch(0.86 0.24 128)",
  "finish-bruise": "oklch(0.58 0.21 305)",
};

export function finishSwatch(id: string): string | undefined {
  return FINISH_SWATCH[id];
}
