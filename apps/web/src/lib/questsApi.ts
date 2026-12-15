// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useQuery } from "@tanstack/react-query";
import { qk } from "./queryKeys";

/** One of this week's quests; see api/quests.ts on the server. */
export type Quest = {
  id: string;
  title: string;
  description: string;
  goal: number;
  progress: number;
  unit: "count" | "minutes";
  completedAt: string | null;
  suggestion: { id: number; title: string; thumbnailFile: string | null } | null;
};

export type QuestWeek = {
  week: string | null;
  start: string | null;
  ends: string | null;
  quests: Quest[];
  /** Completed by the request that fetched this, so announced by it alone. */
  fresh: string[];
  weeksCleared: number;
};

/**
 * This week by the viewer's own calendar: Monday at local midnight, and
 * that date as its name. The server can't know the viewer's time zone, so
 * the browser says where the week begins.
 */
export function weekStart(now: Date): { start: Date; week: string } {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  const week = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, "0")}-${String(start.getDate()).padStart(2, "0")}`;
  return { start, week };
}

export async function fetchQuests(now = new Date()): Promise<QuestWeek> {
  const { start, week } = weekStart(now);
  const res = await fetch(`/api/quests?start=${encodeURIComponent(start.toISOString())}&week=${week}`);
  if (!res.ok) throw new Error(`Failed to load quests: ${res.status}`);
  return res.json();
}

/**
 * The week's quests, kept fresh enough to notice one being finished while
 * you're elsewhere in the app. Keyed on the week, so Monday brings new ones
 * without a reload.
 */
export function useQuests() {
  const { week } = weekStart(new Date());
  return useQuery({
    queryKey: qk.quests(week),
    queryFn: () => fetchQuests(),
    staleTime: 60_000,
    refetchInterval: 120_000,
    refetchOnWindowFocus: true,
  });
}

/** How far along, as the quest counts it: "2 of 3", "95 of 180 min". */
export function questProgressLabel(quest: Pick<Quest, "progress" | "goal" | "unit">): string {
  return quest.unit === "minutes"
    ? `${quest.progress} of ${quest.goal} min`
    : `${quest.progress} of ${quest.goal}`;
}

/** "3 days left", "Last day", from the week's end. */
export function daysLeft(ends: string | null, now = new Date()): string | null {
  if (!ends) return null;
  const days = Math.ceil((new Date(ends).getTime() - now.getTime()) / 86_400_000);
  if (days <= 1) return "Last day";
  return `${days} days left`;
}
