// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import type { Release } from "./releasesApi";

/** A StashDB scene of one of your performers that isn't in the library. Same shape as a new release. */
export type WantedScene = Release;

export type PerformerWanted = {
  configured: boolean;
  /** False until the performer is linked to StashDB; nothing can be checked before that. */
  linked: boolean;
  checkedAt: string | null;
  /** Every scene StashDB lists for them, had or not. */
  total: number;
  /** How many of theirs (at the studios asked about) you already have. */
  owned: number;
  missing: WantedScene[];
};

export type LibraryWanted = {
  configured: boolean;
  checkedAt: string | null;
  /** Scenes missing across everyone, each counted once. */
  total: number;
  /** Performers with something missing, the most missing first: `count` in all, the newest few in `missing`. */
  performers: { performer: { id: number; name: string }; count: number; owned: number; missing: WantedScene[] }[];
  /** Followed performers with nothing missing and something owned: the hunts you've finished. */
  complete: { performer: { id: number; name: string }; owned: number }[];
};

/**
 * One performer's missing scenes. `allStudios` asks for every studio's, as
 * their own page shows; without it, only the studios you collect, as Wanted
 * shows. Left out, it is every studio, so callers from before the option keep
 * what they had.
 */
export async function fetchPerformerWanted(
  performerId: number,
  { allStudios }: { allStudios: boolean } = { allStudios: true },
): Promise<PerformerWanted> {
  const res = await fetch(`/api/performers/${performerId}/missing-scenes${allStudios ? "?studios=all" : ""}`);
  if (!res.ok) throw new Error(`Could not load scenes you don't have: ${res.status}`);
  return res.json();
}

export async function fetchLibraryWanted(): Promise<LibraryWanted> {
  const res = await fetch("/api/stashdb/missing");
  if (!res.ok) throw new Error(`Could not load scenes you don't have: ${res.status}`);
  return res.json();
}

export async function refreshWanted(): Promise<{ checked: number }> {
  const res = await fetch("/api/stashdb/missing/refresh", { method: "POST" });
  if (!res.ok) throw new Error(`Could not check StashDB: ${res.status}`);
  return res.json();
}

/** For the notification bell: Wanted scenes out in the last two weeks. */
export type WantedSummary = { count: number; newest: string | null };

export async function fetchWantedSummary(): Promise<WantedSummary> {
  const res = await fetch("/api/stashdb/missing/summary");
  if (!res.ok) throw new Error(`Could not load new scenes: ${res.status}`);
  return res.json();
}

/** A release from who this profile follows, on the calendar. */
export type CalendarScene = WantedScene & {
  date: string;
  owned: boolean;
  /** When the daily release check first found it; null for older catalogue scenes. */
  foundAt: string | null;
  /** Who it is on the calendar for: the followed performers in it, and its studio if that is followed. */
  sources: string[];
};

export type Calendar = {
  configured: boolean;
  /** False when this profile follows no one linked to StashDB. */
  following: boolean;
  scenes: CalendarScene[];
};

export async function fetchCalendar(): Promise<Calendar> {
  const res = await fetch("/api/stashdb/calendar");
  if (!res.ok) throw new Error(`Could not load the release calendar: ${res.status}`);
  return res.json();
}

export type SuggestedPerformer = {
  stashdbId: string;
  name: string;
  /** Scenes with someone you follow, at studios you collect. */
  scenes: number;
  /** Who of yours they appear with most. */
  with: string[];
  /** Their performer here, if they have one. */
  local: { id: number; hasImage: boolean } | null;
};

export async function fetchSuggestedPerformers(): Promise<SuggestedPerformer[]> {
  const res = await fetch("/api/stashdb/suggested-performers");
  if (!res.ok) throw new Error(`Could not load suggestions: ${res.status}`);
  return (await res.json()).performers;
}

/** Follows someone from StashDB, adding them to the library first if they aren't in it (owner only). */
export async function followFromStashDb(stashdbId: string): Promise<{ performerId: number }> {
  const res = await fetch(`/api/stashdb/performers/${encodeURIComponent(stashdbId)}/follow`, { method: "POST" });
  if (!res.ok) throw new Error(`Could not follow: ${res.status}`);
  return res.json();
}
