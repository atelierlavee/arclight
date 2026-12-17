// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useQuery } from "@tanstack/react-query";
import type { MediaCardItem } from "@/components/MediaCard";
import type { Release } from "@/lib/releasesApi";
import { qk } from "@/lib/queryKeys";
import { weekStart } from "@/lib/questsApi";

/** Muse of the week (server: api/muse.ts). */

export type MusePerformer = { id: number; name: string; hasImage: boolean; hasBanner: boolean; followed: boolean };

export type Muse = {
  week: string;
  start: string;
  pickedBy: "auto" | "hand";
  line: string;
  performer: MusePerformer;
  best: MediaCardItem[];
  fresh: (Release & { owned: boolean })[];
  missing: { linked: boolean; total: number; owned: number; count: number; scenes: Release[] };
};

/** The browser's week, as quests send it. */
export function weekParams(now = new Date()): { start: string; week: string } {
  const { start, week } = weekStart(now);
  return { start: start.toISOString(), week };
}

export function weekQuery(now = new Date()): string {
  const { start, week } = weekParams(now);
  return `start=${encodeURIComponent(start)}&week=${week}`;
}

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) throw new Error(`Request failed: ${res.status}`);
  return res.json() as Promise<T>;
}

export async function fetchMuse(): Promise<{ muse: Muse | null }> {
  return json(await fetch(`/api/muse?${weekQuery()}`));
}

export async function rerollMuse(): Promise<{ muse: Muse | null }> {
  return json(
    await fetch("/api/muse/reroll", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(weekParams()),
    }),
  );
}

export async function pickMuse(performerId: number): Promise<{ muse: Muse | null }> {
  return json(
    await fetch("/api/muse/pick", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ performerId, ...weekParams() }),
    }),
  );
}

export async function fetchMuseCandidates(): Promise<{ performers: { id: number; name: string; favorite: boolean }[] }> {
  return json(await fetch("/api/muse/candidates"));
}

export type PastMuse = { week: string; current: boolean; performer: { id: number; name: string; hasImage: boolean } };

export async function fetchMuseHistory(): Promise<{ muses: PastMuse[] }> {
  return json(await fetch("/api/muse/history"));
}

async function fetchCurrentMuse(): Promise<{ performerId: number | null; week: string | null }> {
  return json(await fetch("/api/muse/current"));
}

/** This week's muse's performer id, for the "Muse" badge; null when there is none. */
export function useMuseId(): number | null {
  const { data } = useQuery({ queryKey: qk.muse.current, queryFn: fetchCurrentMuse, staleTime: 10 * 60_000 });
  return data?.performerId ?? null;
}
