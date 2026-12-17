// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { and, eq, gte, inArray, isNull, or, sql } from "drizzle-orm";
import { db } from "../db/client.js";
import {
  mediaItemPerformers,
  mediaItemTypes,
  mediaItems,
  performers,
  profilePerformerState,
  watchLog,
} from "../db/schema.js";
import { getProfileSetting, setProfileSetting } from "./profileSettings.js";
import { visibleItems } from "./visibility.js";

/**
 * Muse of the week: one performer a week, per profile, who takes over Home.
 *
 * Drawn from the people this profile favourites or follows, and only those
 * with a video it can see, so the takeover always has something to play.
 * Weighted towards whoever has been watched least in the last month: the
 * point is to bring someone back into rotation, not to crown whoever is
 * already on every screen. Nobody repeats within REPEAT_WEEKS.
 *
 * The week is the viewer's own, as for quests (api/quests.ts weekWindow): the
 * browser says when its Monday began. The pick is stored in profile_settings
 * so it holds still all week, across devices, until rerolled or chosen by hand.
 */

/** Nobody is muse twice within this many weeks, while anyone else is eligible. */
export const REPEAT_WEEKS = 8;
/** How many past muses are remembered, for the hall of fame and the repeat rule. */
const HISTORY_LIMIT = 52;
/** How far back "watched lately" looks. */
const LATELY_DAYS = 30;

export type MuseEntry = { week: string; performerId: number };

export type MuseState = {
  /** The week's label (its Monday, YYYY-MM-DD) and when it began. */
  week: string;
  start: string;
  performerId: number;
  pickedBy: "auto" | "hand";
  /** Rerolls this week: part of the seed, so each reroll draws someone new. */
  rerolls: number;
  /** Every muse so far, newest last, the current one included. */
  history: MuseEntry[];
};

export type WeekWindow = { start: Date; week: string };

function readState(value: unknown): MuseState | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Partial<MuseState>;
  if (typeof v.week !== "string" || typeof v.start !== "string" || typeof v.performerId !== "number") return null;
  const history = Array.isArray(v.history)
    ? v.history.filter(
        (entry): entry is MuseEntry =>
          !!entry && typeof entry.week === "string" && typeof entry.performerId === "number",
      )
    : [];
  return {
    week: v.week,
    start: v.start,
    performerId: v.performerId,
    pickedBy: v.pickedBy === "hand" ? "hand" : "auto",
    rerolls: typeof v.rerolls === "number" ? v.rerolls : 0,
    history,
  };
}

export async function readMuseState(profileId: number): Promise<MuseState | null> {
  return readState(await getProfileSetting(profileId, "muse"));
}

export type MuseCandidate = { id: number; name: string; recentSeconds: number; favorite: boolean };

/**
 * Everyone who could be this profile's muse: favourited or followed, not
 * archived, with at least one video this profile can see. With how much of
 * them it watched in the last LATELY_DAYS.
 */
export async function museCandidates(profileId: number): Promise<MuseCandidate[]> {
  const rows = await db
    .select({
      id: performers.id,
      name: performers.name,
      favorite: profilePerformerState.isFavorite,
    })
    .from(profilePerformerState)
    .innerJoin(performers, eq(performers.id, profilePerformerState.performerId))
    .where(
      and(
        eq(profilePerformerState.profileId, profileId),
        or(eq(profilePerformerState.isFavorite, true), sql`${profilePerformerState.followedAt} is not null`),
        isNull(performers.archivedAt),
        sql`exists (
          select 1 from ${mediaItemPerformers}
          join ${mediaItems} on ${mediaItems.id} = ${mediaItemPerformers.mediaItemId}
          join ${mediaItemTypes} on ${mediaItemTypes.id} = ${mediaItems.itemTypeId} and ${mediaItemTypes.name} = 'video'
          where ${mediaItemPerformers.performerId} = ${performers.id} and ${visibleItems(profileId)}
        )`,
      ),
    );
  if (rows.length === 0) return [];

  const since = new Date(Date.now() - LATELY_DAYS * 86_400_000);
  const watched = await db
    .select({
      performerId: mediaItemPerformers.performerId,
      seconds: sql<number>`coalesce(sum(${watchLog.seconds}), 0)::int`,
    })
    .from(watchLog)
    .innerJoin(mediaItemPerformers, eq(mediaItemPerformers.mediaItemId, watchLog.mediaItemId))
    .where(
      and(
        eq(watchLog.profileId, profileId),
        gte(watchLog.hour, since),
        inArray(
          mediaItemPerformers.performerId,
          rows.map((row) => row.id),
        ),
      ),
    )
    .groupBy(mediaItemPerformers.performerId);
  const seconds = new Map(watched.map((row) => [row.performerId, row.seconds]));
  return rows.map((row) => ({ ...row, recentSeconds: seconds.get(row.id) ?? 0 }));
}

/** A small seeded generator, so the same profile, week and reroll draw the same muse. */
function seeded(seed: string): () => number {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let state = h >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Draws one candidate. Recent muses are left out while anyone else is
 * eligible; among the rest, the less watched lately, the likelier — an hour
 * watched halves the weight — and favourites count a little extra.
 */
export function drawMuse(
  candidates: MuseCandidate[],
  history: MuseEntry[],
  exclude: number[],
  seed: string,
): MuseCandidate | null {
  if (candidates.length === 0) return null;
  const recent = new Set(history.slice(-REPEAT_WEEKS).map((entry) => entry.performerId));
  const blocked = new Set(exclude);
  let pool = candidates.filter((c) => !recent.has(c.id) && !blocked.has(c.id));
  // Everyone has had a turn lately: let the least recent back in first.
  if (pool.length === 0) pool = candidates.filter((c) => !blocked.has(c.id));
  if (pool.length === 0) pool = candidates;

  const weights = pool.map((c) => (c.favorite ? 1.5 : 1) / (1 + c.recentSeconds / 3600));
  const total = weights.reduce((sum, w) => sum + w, 0);
  const random = seeded(seed);
  let roll = random() * total;
  for (let i = 0; i < pool.length; i++) {
    roll -= weights[i];
    if (roll <= 0) return pool[i];
  }
  return pool[pool.length - 1];
}

function withEntry(history: MuseEntry[], entry: MuseEntry): MuseEntry[] {
  // One entry per week: a reroll or a hand pick replaces the week's muse.
  const kept = history.filter((past) => past.week !== entry.week);
  return [...kept, entry].slice(-HISTORY_LIMIT);
}

/**
 * This week's muse, drawing one when the week has turned (or the stored one
 * can no longer be shown). Null when this profile has nobody to draw from.
 */
export async function currentMuse(profileId: number, window: WeekWindow): Promise<MuseState | null> {
  const state = await readMuseState(profileId);
  const candidates = await museCandidates(profileId);
  if (state && state.week === window.week && candidates.some((c) => c.id === state.performerId)) return state;

  const history = state?.history ?? [];
  const pick = drawMuse(
    candidates,
    // The week being redrawn doesn't count against its own muse.
    history.filter((entry) => entry.week !== window.week),
    [],
    `${profileId}:${window.week}:0`,
  );
  if (!pick) return null;
  const next: MuseState = {
    week: window.week,
    start: window.start.toISOString(),
    performerId: pick.id,
    pickedBy: "auto",
    rerolls: 0,
    history: withEntry(history, { week: window.week, performerId: pick.id }),
  };
  await setProfileSetting(profileId, "muse", next);
  return next;
}

/** Someone else for this week, drawn the same way. */
export async function rerollMuse(profileId: number, window: WeekWindow): Promise<MuseState | null> {
  const current = await currentMuse(profileId, window);
  if (!current) return null;
  const candidates = await museCandidates(profileId);
  const rerolls = current.rerolls + 1;
  const pick = drawMuse(
    candidates,
    current.history.filter((entry) => entry.week !== window.week),
    [current.performerId],
    `${profileId}:${window.week}:${rerolls}`,
  );
  if (!pick) return current;
  const next: MuseState = {
    ...current,
    performerId: pick.id,
    pickedBy: "auto",
    rerolls,
    history: withEntry(current.history, { week: window.week, performerId: pick.id }),
  };
  await setProfileSetting(profileId, "muse", next);
  return next;
}

/** Makes `performerId` this week's muse, if they could have been drawn. */
export async function chooseMuse(
  profileId: number,
  window: WeekWindow,
  performerId: number,
): Promise<MuseState | null> {
  const candidates = await museCandidates(profileId);
  if (!candidates.some((c) => c.id === performerId)) return null;
  const state = await readMuseState(profileId);
  const history = state?.history ?? [];
  const next: MuseState = {
    week: window.week,
    start: window.start.toISOString(),
    performerId,
    pickedBy: "hand",
    rerolls: state?.week === window.week ? state.rerolls : 0,
    history: withEntry(history, { week: window.week, performerId }),
  };
  await setProfileSetting(profileId, "muse", next);
  return next;
}

/**
 * The muse to show where no week was given (the hero banner, a performer
 * tile): the stored one while its week is still running, so every surface
 * agrees with Home without each needing the browser's clock.
 */
export async function storedMuseIfCurrent(profileId: number, now = new Date()): Promise<MuseState | null> {
  const state = await readMuseState(profileId);
  if (!state) return null;
  const age = now.getTime() - new Date(state.start).getTime();
  // A week, plus a day of slack for time zones either side.
  if (Number.isNaN(age) || age < -86_400_000 || age > 8 * 86_400_000) return null;
  return state;
}

/** The lines the takeover opens with, one per week. */
const MUSE_LINES = [
  "This week, they own you.",
  "Seven days. One obsession.",
  "Clear your schedule. They've taken it.",
  "Every night this week belongs to them.",
  "You didn't choose them. You'll thank us.",
  "Give in. It's only a week.",
  "Back in your head, and staying there.",
  "Lock the door. They're all yours this week.",
];

export function museLine(week: string, performerId: number): string {
  const random = seeded(`${week}:${performerId}:line`);
  return MUSE_LINES[Math.floor(random() * MUSE_LINES.length)];
}
