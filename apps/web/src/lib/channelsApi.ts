// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useQuery } from "@tanstack/react-query";
import { qk } from "./queryKeys";
import { pkey } from "./profileStorage";

/** A channel on the dial, with what's on it now; see api/channels.ts. */
export type Channel = {
  key: string;
  number: number;
  label: string;
  kind: "mix" | "category" | "performer" | "studio" | "tag";
  count: number;
  now: { id: number; title: string; thumbnailFile: string | null; remainingSeconds: number };
  /** What's on now and for the next few hours, for the guide. */
  schedule: { id: number; title: string; startsAt: string; durationSeconds: number }[];
};

export type LineupItem = {
  id: number;
  title: string;
  thumbnailFile: string | null;
  durationSeconds: number;
  studio: string | null;
  performers: string[];
};

export type Lineup = {
  key: string;
  label: string;
  kind: Channel["kind"];
  /** False for a performer, studio or tag opened from its page rather than the dial. */
  onDial: boolean;
  items: LineupItem[];
  index: number;
  offsetSeconds: number;
  serverTime: string;
};

export async function fetchChannels(): Promise<{ channels: Channel[]; serverTime: string }> {
  const res = await fetch("/api/channels");
  if (!res.ok) throw new Error(`Failed to load channels: ${res.status}`);
  return res.json();
}

export async function fetchLineup(key: string): Promise<Lineup> {
  const res = await fetch(`/api/channels/${encodeURIComponent(key)}/lineup`);
  if (!res.ok) throw new Error(`Failed to tune in: ${res.status}`);
  return res.json();
}

export function useChannels() {
  return useQuery({ queryKey: qk.channels.all, queryFn: fetchChannels, staleTime: 30_000 });
}

/**
 * A channel's lineup, fetched once per tune. Never refetched in the
 * background: the schedule is a clock, and swapping the lineup under a
 * playing video would jump to whatever the new one says is on.
 */
export function useLineup(key: string | null) {
  return useQuery({
    queryKey: qk.channels.lineup(key ?? ""),
    queryFn: () => fetchLineup(key!),
    enabled: key !== null,
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  });
}

/**
 * The channel `step` places along the dial from `key`, wrapping at both ends.
 * From a channel that isn't on the dial (one opened from a performer's page),
 * up goes to the first and down to the last.
 */
export function stepChannel(channels: Channel[], key: string | null, step: number): Channel | null {
  if (channels.length === 0) return null;
  const at = channels.findIndex((channel) => channel.key === key);
  if (at < 0) return step > 0 ? channels[0] : channels[channels.length - 1];
  return channels[(((at + step) % channels.length) + channels.length) % channels.length];
}

/** The keys a channel off the dial can have: any performer, studio or tag. */
export const AD_HOC_KEY = /^(performer|studio|tag)-\d{1,9}$/;

/** The link to watch a performer, studio or tag as a channel. */
export function channelLink(kind: "performer" | "studio" | "tag", id: number) {
  return { to: "/channels" as const, search: { c: `${kind}-${id}` } };
}

const LAST_KEY = "channels-last";

/** The channel last watched, to come back to. */
export function readLastChannel(): string | null {
  try {
    return localStorage.getItem(pkey(LAST_KEY));
  } catch {
    return null;
  }
}

export function writeLastChannel(key: string): void {
  try {
    localStorage.setItem(pkey(LAST_KEY), key);
  } catch {
    // Not remembered; the first channel is a fine place to start.
  }
}

/** The guide's window: from the last half hour, this long. */
export const GUIDE_SPAN_MS = 2.5 * 60 * 60 * 1000;

export function guideStart(nowMs: number): number {
  const half = 30 * 60 * 1000;
  return Math.floor(nowMs / half) * half;
}

/**
 * Where a programme sits on a guide row, as percentages of the window, cut
 * to the window at both ends. Null when it falls outside it altogether.
 */
export function guideBlock(
  startsAtMs: number,
  durationSeconds: number,
  windowStart: number,
  spanMs = GUIDE_SPAN_MS,
): { left: number; width: number } | null {
  const from = Math.max(startsAtMs, windowStart);
  const to = Math.min(startsAtMs + durationSeconds * 1000, windowStart + spanMs);
  if (to <= from) return null;
  return { left: ((from - windowStart) / spanMs) * 100, width: ((to - from) / spanMs) * 100 };
}

/** The sleep timer's settings, in minutes, cycled through by S. */
export const SLEEP_STEPS = [15, 30, 60, 90] as const;

/**
 * The next sleep setting: the shortest step longer than what's left, so
 * pressing S with 20 minutes to go gives 30, and past the last step, off.
 */
export function nextSleep(minutesLeft: number | null): number | null {
  if (minutesLeft === null) return SLEEP_STEPS[0];
  return SLEEP_STEPS.find((step) => step > minutesLeft + 0.5) ?? null;
}

/** "48 min left", "Ending", for the guide. */
export function remainingLabel(seconds: number): string {
  if (seconds < 60) return "Ending";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min left`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min left`;
}

/** The wall-clock time something `inSeconds` from now starts, as "21:40". */
export function airTime(inSeconds: number, now = new Date()): string {
  const at = new Date(now.getTime() + inSeconds * 1000);
  return at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}
