// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

/** One stretch of the Moments feed, from GET /api/moments. */
export type Moment = {
  itemId: number;
  title: string;
  thumbnailFile: string | null;
  durationSeconds: number | null;
  startSeconds: number;
  endSeconds: number;
  source: "chapter" | "fire" | "replayed" | "marker" | "unseen" | "unfinished";
  label: string | null;
  studio: { id: number; name: string } | null;
  performers: { id: number; name: string }[];
  tagIds: number[];
};

/** How many already-shown ids to send back: the server reads at most 400. */
const EXCLUDE_SENT = 400;

export async function fetchMoments(shown: number[] = []): Promise<Moment[]> {
  const recent = shown.slice(-EXCLUDE_SENT);
  const query = recent.length ? `?exclude=${recent.join(",")}` : "";
  const res = await fetch(`/api/moments${query}`);
  if (!res.ok) throw new Error(`Could not load moments: ${res.status}`);
  return ((await res.json()) as { moments: Moment[] }).moments;
}

/** A word on where a moment came from, over its title. */
export function sourceLabel(moment: Moment): string {
  switch (moment.source) {
    case "chapter":
      return "Favourite chapter";
    case "fire":
      return "Marked hot";
    case "replayed":
      return "Most replayed";
    case "marker":
      return "Chapter";
    case "unseen":
      return "Never watched";
    case "unfinished":
      return "Unfinished";
  }
}

/**
 * What this session has shown it likes: a weight per performer, studio, tag
 * and kind of moment, nudged up by what you stay on and down by what you
 * swipe straight past. Lives as long as the feed is open; nothing is saved.
 */
export type Taste = Map<string, number>;

export function createTaste(): Taste {
  return new Map();
}

/** How strongly each part of a moment counts towards liking it. */
const WEIGHT = { performer: 1, studio: 0.6, tag: 0.25, source: 0.4 } as const;
/** Swiped away before this share of a moment: a skip. */
const SKIP_BELOW = 0.15;
/** Watched to here or further: a keeper. */
const KEPT_FROM = 0.8;

function features(moment: Moment): [string, number][] {
  return [
    ...moment.performers.map((p): [string, number] => [`p:${p.id}`, WEIGHT.performer]),
    ...(moment.studio ? [[`s:${moment.studio.id}`, WEIGHT.studio] as [string, number]] : []),
    ...moment.tagIds.map((id): [string, number] => [`t:${id}`, WEIGHT.tag]),
    [`k:${moment.source}`, WEIGHT.source],
  ];
}

/**
 * How much watching `share` (0–1) of a moment says about it: -1 for a skip,
 * +1 for watching it out, a sliding scale between. Opening the whole video
 * says the most of all.
 */
export function signalFor(share: number, openedFull = false): number {
  if (openedFull) return 2;
  if (share < SKIP_BELOW) return -1;
  if (share >= KEPT_FROM) return 1;
  return (share - 0.4) * 1.5;
}

/** Folds one viewing into the taste. */
export function learn(taste: Taste, moment: Moment, signal: number): void {
  for (const [key, weight] of features(moment)) taste.set(key, (taste.get(key) ?? 0) + signal * weight);
}

/** How much this session should like `moment`, from what it has learned. */
export function score(taste: Taste, moment: Moment): number {
  let total = 0;
  for (const [key] of features(moment)) {
    const learned = taste.get(key);
    if (learned) total += learned;
  }
  return total;
}

/** A small fixed wobble per video, so equal scores don't always fall in id order. */
function jitter(itemId: number): number {
  let h = Math.imul(itemId ^ 0x9e3779b9, 0x85ebca6b);
  h ^= h >>> 13;
  return ((h >>> 0) % 1000) / 1000 - 0.5;
}

/**
 * The moments still to come, best first by this session's taste — and never
 * the same performer twice running when something else is there to put
 * between them, so one strong liking doesn't turn the feed into one person.
 * `after` is the moment on screen, which the first pick shouldn't repeat.
 */
export function rerank(upcoming: Moment[], taste: Taste, after?: Moment): Moment[] {
  const scored = upcoming
    .map((moment) => ({ moment, value: score(taste, moment) + jitter(moment.itemId) * 0.3 }))
    .sort((a, b) => b.value - a.value)
    .map((entry) => entry.moment);
  const out: Moment[] = [];
  let previous = after;
  while (scored.length > 0) {
    const shares = (m: Moment) =>
      previous !== undefined && m.performers.some((p) => previous!.performers.some((q) => q.id === p.id));
    const index = scored.findIndex((m) => !shares(m));
    const [next] = scored.splice(index === -1 ? 0 : index, 1);
    out.push(next);
    previous = next;
  }
  return out;
}
