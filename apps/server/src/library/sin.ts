// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { sql, type SQL } from "drizzle-orm";
import { db } from "../db/client.js";
import { profileSinEvents } from "../db/schema.js";
import { getProfileSetting, setProfileSetting } from "./profileSettings.js";
import { itemNotHidden } from "./profileState.js";
import { visibleItemsSql } from "./visibility.js";
import { getAchievements } from "../api/achievements.js";

/**
 * Sin: the points behind ranks and seasons.
 *
 * Nothing awards sin as it happens. Every source is history the app already
 * keeps — the watch log, finish times, follows, trophies, quests, fire marks —
 * and `syncSin` turns it into ledger rows (profile_sin_events), one per award,
 * unique on (profile, kind, ref). Running it again changes nothing, so it can
 * run on every request for the progress, and a rule change is a re-sync away
 * rather than a migration.
 *
 * Per-day amounts (watching, fire marks, curating) are upserted, because
 * today's row grows during the day; everything else is insert-once, so an
 * award can never be paid twice.
 *
 * Vault items earn nothing, the same rule quests and Stats follow: sin from a
 * hidden video would show up as a jump nobody could explain. A decoy profile
 * earns nothing because itemNotHidden is false for every item on one.
 */

// --- rules -----------------------------------------------------------------

export const SIN = {
  perMinute: 1,
  watchDailyCap: 120,
  finish: 20,
  discover: 30,
  quest: 100,
  questWeekBonus: 100,
  trophy: { 1: 150, 2: 300, 3: 600 } as Record<number, number>,
  follow: 10,
  followWeeklyCap: 5,
  curate: 5,
  curateDailyCap: 50,
  fire: 2,
  fireDailyCap: 40,
  challenge: 500,
} as const;

export const RANKS = [
  { name: "Curious", min: 0 },
  { name: "Tempted", min: 500 },
  { name: "Hooked", min: 1_500 },
  { name: "Devoted", min: 4_000 },
  { name: "Obsessed", min: 8_000 },
  { name: "Insatiable", min: 15_000 },
  { name: "Depraved", min: 30_000 },
  { name: "Legend", min: 60_000 },
] as const;

export const PER_LEVEL = 300;
export const MAX_LEVEL = 30;

/** Season names, in order; they repeat once used up. */
const SEASON_NAMES = ["Velvet", "Afterhours", "Midnight", "Obsidian", "Crimson", "Nocturne", "Hush", "Undertow"];
/** The quarter ranks and seasons launched in: season 1. */
const FIRST_SEASON = { year: 2026, quarter: 4 };

export type RewardKind = "finish" | "ring" | "flair";
export type Reward = { id: string; kind: RewardKind; name: string; level: number; description: string };

/**
 * Unlocked by reaching a season level, in any season, and kept for good.
 * Finishes are accents the hue slider can't make — their lightness and
 * chroma are fixed outside the range a plain hue gets — so they are worth
 * earning. The flair is the exception: one per season, for reaching the top.
 */
export const REWARDS: Reward[] = [
  { id: "finish-oxblood", kind: "finish", name: "Oxblood", level: 3, description: "A deep, dried-blood red accent." },
  { id: "ring-ember", kind: "ring", name: "Ember ring", level: 6, description: "Your rank badge smoulders." },
  { id: "finish-neon-rose", kind: "finish", name: "Neon rose", level: 10, description: "A pink too loud for daylight." },
  { id: "finish-molten-gold", kind: "finish", name: "Molten gold", level: 15, description: "Liquid gold, everywhere." },
  { id: "finish-absinthe", kind: "finish", name: "Absinthe", level: 20, description: "A poisonous green glow." },
  { id: "finish-bruise", kind: "finish", name: "Bruise", level: 25, description: "Violet, fading at the edges." },
];

export function flairReward(season: Season): Reward {
  return {
    id: `flair-${season.key}`,
    kind: "flair",
    name: `${season.name} veteran`,
    level: MAX_LEVEL,
    description: `Reached level ${MAX_LEVEL} in Season ${season.number}: ${season.name}.`,
  };
}

// --- seasons ---------------------------------------------------------------

export type Season = { key: string; number: number; name: string; start: Date; end: Date };

/** The season (calendar quarter, UTC) an instant falls in. */
export function seasonFor(at: Date): Season {
  const year = at.getUTCFullYear();
  const quarter = Math.floor(at.getUTCMonth() / 3) + 1;
  return seasonOf(year, quarter);
}

function seasonOf(year: number, quarter: number): Season {
  const number = (year - FIRST_SEASON.year) * 4 + (quarter - FIRST_SEASON.quarter) + 1;
  // History from before launch still counts for lifetime sin; its quarters
  // just aren't numbered seasons, so they wear a plain name.
  const name =
    number >= 1 ? SEASON_NAMES[(number - 1) % SEASON_NAMES.length] : `${year} Q${quarter}`;
  return {
    key: `${year}-Q${quarter}`,
    number,
    name,
    start: new Date(Date.UTC(year, (quarter - 1) * 3, 1)),
    end: new Date(Date.UTC(year, quarter * 3, 1)),
  };
}

export function seasonByKey(key: string): Season | null {
  const match = /^(\d{4})-Q([1-4])$/.exec(key);
  return match ? seasonOf(Number(match[1]), Number(match[2])) : null;
}

export function levelFor(seasonSin: number): number {
  return Math.min(MAX_LEVEL, Math.floor(seasonSin / PER_LEVEL) + 1);
}

export function rankIndexFor(sin: number): number {
  let index = 0;
  RANKS.forEach((rank, i) => {
    if (sin >= rank.min) index = i;
  });
  return index;
}

// --- stored state ----------------------------------------------------------

export type SinState = {
  /** Rated + tiered + noted videos at the last sync; curating is paid on the increase. */
  curateSeen?: number;
  /** Highest rank index reached. Ranks never drop, even if sin is recalculated down. */
  peakRank: number;
  /** Highest season level reached in any season; rewards key off it. */
  peakLevel: number;
  /** Whether the one-time "this is where you start" reveal has been seen. */
  revealed: boolean;
  /** What the viewer has already been told about, so each moment shows once. */
  ack: { rank: number; season: string; level: number; rewards: string[] };
  /** Reward id → when it unlocked. */
  unlocked: Record<string, string>;
  /** The chosen finish (reward id), or null for the normal accent. */
  finish: string | null;
};

const EMPTY_STATE: SinState = {
  peakRank: 0,
  peakLevel: 1,
  revealed: false,
  ack: { rank: 0, season: "", level: 1, rewards: [] },
  unlocked: {},
  finish: null,
};

export async function readSinState(profile: number): Promise<SinState> {
  const value = (await getProfileSetting(profile, "sin")) as Partial<SinState> | null;
  if (!value || typeof value !== "object") return structuredClone(EMPTY_STATE);
  const ack = (value.ack ?? {}) as Partial<SinState["ack"]>;
  return {
    curateSeen: typeof value.curateSeen === "number" ? value.curateSeen : undefined,
    peakRank: Number.isInteger(value.peakRank) ? Number(value.peakRank) : 0,
    peakLevel: Number.isInteger(value.peakLevel) ? Number(value.peakLevel) : 1,
    revealed: value.revealed === true,
    ack: {
      rank: Number.isInteger(ack.rank) ? Number(ack.rank) : 0,
      season: typeof ack.season === "string" ? ack.season : "",
      level: Number.isInteger(ack.level) ? Number(ack.level) : 1,
      rewards: Array.isArray(ack.rewards) ? ack.rewards.filter((r): r is string => typeof r === "string") : [],
    },
    unlocked:
      value.unlocked && typeof value.unlocked === "object"
        ? Object.fromEntries(Object.entries(value.unlocked).filter(([, at]) => typeof at === "string"))
        : {},
    finish: typeof value.finish === "string" ? value.finish : null,
  };
}

export async function writeSinState(profile: number, state: SinState): Promise<void> {
  await setProfileSetting(profile, "sin", state);
}

// --- ledger ----------------------------------------------------------------

type Award = { kind: string; ref: string; points: number; at: Date };

const CHUNK = 500;

/** Insert-once awards: a row already there is left exactly as it was. */
async function insertOnce(profile: number, awards: Award[]): Promise<void> {
  for (let i = 0; i < awards.length; i += CHUNK) {
    const chunk = awards.slice(i, i + CHUNK).filter((a) => a.points > 0);
    if (chunk.length === 0) continue;
    await db
      .insert(profileSinEvents)
      .values(chunk.map((a) => ({ profileId: profile, ...a })))
      .onConflictDoNothing();
  }
}

/** Per-day amounts: today's row is rewritten as the day goes on. */
async function upsert(profile: number, awards: Award[]): Promise<void> {
  for (let i = 0; i < awards.length; i += CHUNK) {
    const chunk = awards.slice(i, i + CHUNK);
    if (chunk.length === 0) continue;
    await db
      .insert(profileSinEvents)
      .values(chunk.map((a) => ({ profileId: profile, ...a })))
      .onConflictDoUpdate({
        target: [profileSinEvents.profileId, profileSinEvents.kind, profileSinEvents.ref],
        set: { points: sql`excluded.points`, at: sql`excluded.at` },
      });
  }
}

async function rows<T>(query: SQL): Promise<T[]> {
  return (await db.execute<T & Record<string, unknown>>(query)).rows as T[];
}

/** A UTC instant from Postgres as ISO text, whatever the session's time zone. */
const utc = (column: SQL) => sql`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;
const day = (iso: string) => iso.slice(0, 10);
const dayStart = (d: string) => new Date(`${d}T00:00:00Z`);

/** Monday (UTC) of the week an instant falls in, as YYYY-MM-DD. */
function weekOf(at: Date): string {
  const start = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()));
  start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
  return start.toISOString().slice(0, 10);
}

const notHidden = (profile: number) => itemNotHidden(profile, sql.raw("mi.id"));

async function watchAwards(profile: number): Promise<Award[]> {
  const data = await rows<{ d: string; s: string }>(sql`
    select to_char(wl.hour at time zone 'UTC', 'YYYY-MM-DD') as d, sum(wl.seconds) as s
    from watch_log wl join media_items mi on mi.id = wl.media_item_id
    where wl.profile_id = ${profile} and ${notHidden(profile)}
    group by 1
  `);
  return data.map((r) => ({
    kind: "watch",
    ref: r.d,
    points: Math.min(SIN.watchDailyCap, Math.floor(Number(r.s) / 60) * SIN.perMinute),
    at: dayStart(r.d),
  }));
}

async function finishAwards(profile: number): Promise<Award[]> {
  // Only the latest finish of each video is kept by playback_states, so a
  // finish the ledger never saw (from before this existed) counts once.
  // Later ones are caught as they happen, one per video per day.
  const data = await rows<{ id: number; at: string }>(sql`
    select ps.media_item_id as id, to_char(ps.completed_at, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as at
    from playback_states ps join media_items mi on mi.id = ps.media_item_id
    where ps.profile_id = ${profile} and ps.completed_at is not null and ${notHidden(profile)}
  `);
  return data.map((r) => ({ kind: "finish", ref: `${r.id}:${day(r.at)}`, points: SIN.finish, at: new Date(r.at) }));
}

async function discoverAwards(profile: number): Promise<Award[]> {
  const performers = await rows<{ id: number; at: string }>(sql`
    select mip.performer_id as id, ${utc(sql`min(wl.hour)`)} as at
    from watch_log wl
    join media_items mi on mi.id = wl.media_item_id
    join media_item_performers mip on mip.media_item_id = wl.media_item_id
    where wl.profile_id = ${profile} and ${notHidden(profile)}
    group by mip.performer_id
  `);
  const studios = await rows<{ id: number; at: string }>(sql`
    select mi.studio_id as id, ${utc(sql`min(wl.hour)`)} as at
    from watch_log wl join media_items mi on mi.id = wl.media_item_id
    where wl.profile_id = ${profile} and mi.studio_id is not null and ${notHidden(profile)}
    group by mi.studio_id
  `);
  return [
    ...performers.map((r) => ({ kind: "discover", ref: `p:${r.id}`, points: SIN.discover, at: new Date(r.at) })),
    ...studios.map((r) => ({ kind: "discover", ref: `s:${r.id}`, points: SIN.discover, at: new Date(r.at) })),
  ];
}

async function followAwards(profile: number): Promise<Award[]> {
  const data = await rows<{ ref: string; at: string }>(sql`
    select 'p:' || performer_id as ref, ${utc(sql`followed_at`)} as at
    from profile_performer_state where profile_id = ${profile} and followed_at is not null
    union all
    select 's:' || studio_id as ref, ${utc(sql`followed_at`)} as at
    from profile_studio_state where profile_id = ${profile} and followed_at is not null
  `);
  // At most five paid follows a week, the earliest first, so following a
  // whole studio's cast in one sitting isn't a shortcut to a rank.
  const perWeek = new Map<string, number>();
  const awards: Award[] = [];
  for (const r of data.sort((a, b) => a.at.localeCompare(b.at))) {
    const at = new Date(r.at);
    const week = weekOf(at);
    const used = perWeek.get(week) ?? 0;
    if (used >= SIN.followWeeklyCap) continue;
    perWeek.set(week, used + 1);
    awards.push({ kind: "follow", ref: r.ref, points: SIN.follow, at });
  }
  return awards;
}

async function trophyAwards(profile: number): Promise<Award[]> {
  const record = await getAchievements(profile);
  return Object.entries(record.unlocked).map(([id, at]) => ({
    kind: "trophy",
    ref: id,
    // A trophy recorded before tiers were sent along counts as bronze.
    points: SIN.trophy[record.tiers?.[id] ?? 1] ?? SIN.trophy[1],
    at: new Date(at),
  }));
}

type QuestStore = { week?: unknown; picks?: unknown; completed?: unknown; cleared?: unknown };

/**
 * Quests keep only this week's completions, and the weeks with all three
 * done. Each quest is paid by its position in its week (`week:0..2`), so a
 * week credited quest by quest while it ran and again later as "cleared"
 * lands on the same three refs and is paid once.
 */
export function questAwards(value: unknown): Award[] {
  if (!value || typeof value !== "object") return [];
  const stored = value as QuestStore;
  const awards: Award[] = [];
  const week = typeof stored.week === "string" ? stored.week : null;
  const picks = Array.isArray(stored.picks) ? stored.picks : [];
  const completed =
    stored.completed && typeof stored.completed === "object" ? (stored.completed as Record<string, unknown>) : {};
  if (week) {
    for (const [id, at] of Object.entries(completed)) {
      const position = picks.indexOf(id);
      if (position < 0 || typeof at !== "string" || Number.isNaN(Date.parse(at))) continue;
      awards.push({ kind: "quest", ref: `${week}:${position}`, points: SIN.quest, at: new Date(at) });
    }
  }
  const cleared = Array.isArray(stored.cleared) ? stored.cleared.filter((w): w is string => typeof w === "string") : [];
  for (const w of cleared) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(w)) continue;
    const end = new Date(dayStart(w).getTime() + 6 * 24 * 60 * 60 * 1000);
    for (let position = 0; position < 3; position++) {
      awards.push({ kind: "quest", ref: `${w}:${position}`, points: SIN.quest, at: end });
    }
    awards.push({ kind: "quest-week", ref: w, points: SIN.questWeekBonus, at: end });
  }
  return awards;
}

/** Credits a quest week, called by the quests route before it starts a new one. */
export async function creditQuests(profile: number, value: unknown): Promise<void> {
  await insertOnce(profile, questAwards(value));
}

async function fireAwards(profile: number): Promise<Award[]> {
  const data = await rows<{ d: string; n: string }>(sql`
    select to_char(fm.created_at at time zone 'UTC', 'YYYY-MM-DD') as d, count(*) as n
    from fire_marks fm join media_items mi on mi.id = fm.media_item_id
    where fm.profile_id = ${profile} and ${notHidden(profile)}
    group by 1
  `);
  return data.map((r) => ({
    kind: "fire",
    ref: r.d,
    points: Math.min(SIN.fireDailyCap, Number(r.n) * SIN.fire),
    at: dayStart(r.d),
  }));
}

async function curatedCount(profile: number): Promise<number> {
  const visible = visibleItemsSql("mi", profile);
  const [row] = await rows<{ n: string }>(sql`
    select
      count(*) filter (where pis.rating is not null) +
      count(*) filter (where pis.tier is not null) +
      count(*) filter (where pis.note is not null) as n
    from profile_item_state pis
    join media_items mi on mi.id = pis.media_item_id
    where pis.profile_id = ${profile} and ${visible} and ${notHidden(profile)}
  `);
  return Number(row?.n ?? 0);
}

/**
 * Ratings, tiers and notes carry no time, so they are paid on the increase
 * since the last sync, up to the daily cap. The first sync pays for what was
 * already there in one go: the past is credited, not capped.
 */
async function curateAwards(profile: number, state: SinState, now: Date): Promise<Award[]> {
  const current = await curatedCount(profile);
  if (state.curateSeen === undefined) {
    state.curateSeen = current;
    return [{ kind: "curate", ref: "backfill", points: current * SIN.curate, at: now }];
  }
  const delta = current - state.curateSeen;
  state.curateSeen = current;
  if (delta <= 0) return [];
  const today = now.toISOString().slice(0, 10);
  const [existing] = await rows<{ points: number }>(sql`
    select points from profile_sin_events where profile_id = ${profile} and kind = 'curate' and ref = ${today}
  `);
  const already = Number(existing?.points ?? 0);
  const points = Math.min(SIN.curateDailyCap, already + delta * SIN.curate);
  if (points === already) return [];
  return [{ kind: "curate", ref: today, points, at: dayStart(today) }];
}

// --- season challenges -----------------------------------------------------

export type ChallengeView = {
  id: string;
  title: string;
  description: string;
  goal: number;
  progress: number;
  unit: "count" | "minutes";
  done: boolean;
};

type ChallengeDef = {
  id: string;
  title: string;
  description: string;
  goal: number;
  unit?: "minutes";
  progress: (profile: number, season: Season, quests: unknown) => Promise<number>;
};

const inSeason = (column: SQL, season: Season) =>
  sql`${column} >= ${season.start.toISOString()} and ${column} < ${season.end.toISOString()}`;

async function scalar(query: SQL): Promise<number> {
  const [row] = await rows<{ n: string | number | null }>(query);
  return Number(row?.n ?? 0);
}

/** Watched for five minutes or more this season, as a subquery of item ids. */
const watchedInSeason = (profile: number, season: Season) => sql`(
  select wl.media_item_id from watch_log wl join media_items mi on mi.id = wl.media_item_id
  where wl.profile_id = ${profile} and ${inSeason(sql`wl.hour`, season)} and ${notHidden(profile)}
  group by wl.media_item_id having sum(wl.seconds) >= 300
)`;

export const CHALLENGES: ChallengeDef[] = [
  {
    id: "new-blood",
    title: "New blood",
    description: "Watch 10 performers you'd never seen before.",
    goal: 10,
    progress: (profile, season) =>
      scalar(sql`
        select count(*) as n from (
          select mip.performer_id, min(wl.hour) as first
          from watch_log wl
          join media_items mi on mi.id = wl.media_item_id
          join media_item_performers mip on mip.media_item_id = wl.media_item_id
          where wl.profile_id = ${profile} and ${notHidden(profile)}
          group by mip.performer_id
        ) firsts where ${inSeason(sql`firsts.first`, season)}
      `),
  },
  {
    id: "studio-crawl",
    title: "Studio crawl",
    description: "Watch scenes from 5 different studios.",
    goal: 5,
    progress: (profile, season) =>
      scalar(sql`
        select count(distinct mi.studio_id) as n from media_items mi
        where mi.studio_id is not null and mi.id in ${watchedInSeason(profile, season)}
      `),
  },
  {
    id: "finish-twenty",
    title: "To the very end",
    description: "Finish 20 videos.",
    goal: 20,
    progress: (profile, season) =>
      scalar(sql`
        select count(*) as n from playback_states ps join media_items mi on mi.id = ps.media_item_id
        where ps.profile_id = ${profile} and ${inSeason(sql`ps.completed_at`, season)} and ${notHidden(profile)}
      `),
  },
  {
    id: "decades",
    title: "Through the decades",
    description: "Watch scenes released in 3 different decades.",
    goal: 3,
    progress: (profile, season) =>
      scalar(sql`
        select count(distinct floor(extract(year from mi.release_date) / 10)) as n from media_items mi
        where mi.release_date is not null and mi.id in ${watchedInSeason(profile, season)}
      `),
  },
  {
    id: "marathon",
    title: "All night long",
    description: "Watch for three hours in a single day.",
    goal: 180,
    unit: "minutes",
    progress: async (profile, season) =>
      Math.floor(
        (await scalar(sql`
          select coalesce(max(s), 0) as n from (
            select sum(wl.seconds) as s from watch_log wl join media_items mi on mi.id = wl.media_item_id
            where wl.profile_id = ${profile} and ${inSeason(sql`wl.hour`, season)} and ${notHidden(profile)}
            group by (wl.hour at time zone 'UTC')::date
          ) days
        `)) / 60,
      ),
  },
  {
    id: "devotion",
    title: "Devotion",
    description: "Watch something on 30 different days.",
    goal: 30,
    progress: (profile, season) =>
      scalar(sql`
        select count(*) as n from (
          select 1 from watch_log wl join media_items mi on mi.id = wl.media_item_id
          where wl.profile_id = ${profile} and ${inSeason(sql`wl.hour`, season)} and ${notHidden(profile)}
          group by (wl.hour at time zone 'UTC')::date having sum(wl.seconds) >= 60
        ) days
      `),
  },
  {
    id: "fire-starter",
    title: "Fire starter",
    description: "Mark 50 moments with the fire button.",
    goal: 50,
    progress: (profile, season) =>
      scalar(sql`
        select count(*) as n from fire_marks fm join media_items mi on mi.id = fm.media_item_id
        where fm.profile_id = ${profile} and ${inSeason(sql`fm.created_at`, season)} and ${notHidden(profile)}
      `),
  },
  {
    id: "hooked",
    title: "Hooked",
    description: "Clear every weekly quest in 4 different weeks.",
    goal: 4,
    progress: async (_profile, season, quests) => {
      const cleared = (quests as QuestStore | null)?.cleared;
      if (!Array.isArray(cleared)) return 0;
      return cleared.filter((w) => typeof w === "string" && dayStart(w) >= season.start && dayStart(w) < season.end)
        .length;
    },
  },
];

async function challengeViews(profile: number, season: Season, quests: unknown): Promise<ChallengeView[]> {
  const views: ChallengeView[] = [];
  for (const def of CHALLENGES) {
    const progress = Math.min(def.goal, await def.progress(profile, season, quests));
    views.push({
      id: def.id,
      title: def.title,
      description: def.description,
      goal: def.goal,
      progress,
      unit: def.unit ?? "count",
      done: progress >= def.goal,
    });
  }
  return views;
}

// --- the whole picture -----------------------------------------------------

export type ProgressView = {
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
  challenges: ChallengeView[];
  rewards: (Reward & { unlockedAt: string | null })[];
  finish: string | null;
  flair: string | null;
  history: { key: string; number: number; name: string; level: number }[];
  announcements: { reveal: { rank: string } | null; rankUp: { rank: string } | null; levelUp: { level: number } | null; unlocks: string[] };
};

/** Brings the ledger up to date from every source. Safe to repeat. */
export async function syncSin(profile: number, state: SinState, now: Date): Promise<void> {
  const quests = await getProfileSetting(profile, "quests");
  await upsert(profile, await watchAwards(profile));
  await upsert(profile, await fireAwards(profile));
  await upsert(profile, await curateAwards(profile, state, now));
  await insertOnce(profile, [
    ...(await finishAwards(profile)),
    ...(await discoverAwards(profile)),
    ...(await followAwards(profile)),
    ...(await trophyAwards(profile)),
    ...questAwards(quests),
  ]);
  const season = seasonFor(now);
  const views = await challengeViews(profile, season, quests);
  await insertOnce(
    profile,
    views.filter((c) => c.done).map((c) => ({ kind: "challenge", ref: `${season.key}:${c.id}`, points: SIN.challenge, at: now })),
  );
}

/** Lifetime sin, and sin per season key. */
async function totals(profile: number): Promise<{ lifetime: number; bySeason: Map<string, number> }> {
  const data = await rows<{ y: number; q: number; points: string }>(sql`
    select extract(year from at at time zone 'UTC')::int as y,
           extract(quarter from at at time zone 'UTC')::int as q,
           sum(points) as points
    from profile_sin_events where profile_id = ${profile}
    group by 1, 2
  `);
  const bySeason = new Map<string, number>();
  let lifetime = 0;
  for (const r of data) {
    const points = Number(r.points);
    lifetime += points;
    bySeason.set(`${r.y}-Q${r.q}`, points);
  }
  return { lifetime, bySeason };
}

/**
 * Syncs, then works out rank, season, rewards and what's new to announce.
 * The state is updated (peaks, unlocks, curate baseline) but announcements
 * are only cleared by `acknowledge`, so a moment survives a reload until the
 * viewer has actually seen it.
 */
export async function progressFor(profile: number, now = new Date()): Promise<ProgressView> {
  const state = await readSinState(profile);
  await syncSin(profile, state, now);
  const { lifetime, bySeason } = await totals(profile);
  const season = seasonFor(now);
  const seasonSin = bySeason.get(season.key) ?? 0;
  const level = levelFor(seasonSin);

  state.peakRank = Math.max(state.peakRank, rankIndexFor(lifetime));
  const allSeasonLevels = [...bySeason.entries()].map(([key, points]) => ({ key, level: levelFor(points) }));
  state.peakLevel = Math.max(state.peakLevel, level, ...allSeasonLevels.map((s) => s.level));

  const stamp = now.toISOString();
  for (const reward of REWARDS) {
    if (state.peakLevel >= reward.level && !state.unlocked[reward.id]) state.unlocked[reward.id] = stamp;
  }
  for (const s of allSeasonLevels) {
    const known = seasonByKey(s.key);
    if (known && known.number >= 1 && s.level >= MAX_LEVEL) {
      const flair = flairReward(known);
      if (!state.unlocked[flair.id]) state.unlocked[flair.id] = stamp;
    }
  }
  if (state.finish && !state.unlocked[state.finish]) state.finish = null;
  await writeSinState(profile, state);

  const rank = RANKS[state.peakRank];
  const nextRank = RANKS[state.peakRank + 1] ?? null;
  const seasonFlair = flairReward(season);
  const rewards = [...REWARDS, seasonFlair].map((r) => ({ ...r, unlockedAt: state.unlocked[r.id] ?? null }));
  // Earlier seasons' flairs that were won are rewards too, just no longer winnable.
  for (const id of Object.keys(state.unlocked)) {
    if (!id.startsWith("flair-") || id === seasonFlair.id) continue;
    const past = seasonByKey(id.slice("flair-".length));
    if (past) rewards.push({ ...flairReward(past), unlockedAt: state.unlocked[id] });
  }
  const flairs = Object.keys(state.unlocked).filter((id) => id.startsWith("flair-")).sort();
  const latestFlair = flairs.length > 0 ? seasonByKey(flairs[flairs.length - 1].slice("flair-".length)) : null;

  const history = allSeasonLevels
    .map((s) => ({ season: seasonByKey(s.key), level: s.level, key: s.key }))
    .filter((s): s is { season: Season; level: number; key: string } => !!s.season && s.season.number >= 1 && s.key !== season.key)
    .sort((a, b) => b.season.number - a.season.number)
    .map((s) => ({ key: s.key, number: s.season.number, name: s.season.name, level: s.level }));

  const unlocks = Object.keys(state.unlocked).filter((id) => !state.ack.rewards.includes(id));
  const announcements: ProgressView["announcements"] = !state.revealed
    ? { reveal: { rank: rank.name }, rankUp: null, levelUp: null, unlocks: [] }
    : {
        reveal: null,
        rankUp: state.peakRank > state.ack.rank ? { rank: rank.name } : null,
        levelUp:
          (state.ack.season === season.key ? level > state.ack.level : level > 1) ? { level } : null,
        unlocks,
      };

  return {
    sin: lifetime,
    rank: { index: state.peakRank, name: rank.name, min: rank.min, next: nextRank ? { name: nextRank.name, min: nextRank.min } : null },
    season: {
      key: season.key,
      number: season.number,
      name: season.name,
      start: season.start.toISOString(),
      end: season.end.toISOString(),
      sin: seasonSin,
      level,
      levelSin: level >= MAX_LEVEL ? PER_LEVEL : seasonSin % PER_LEVEL,
      perLevel: PER_LEVEL,
      maxLevel: MAX_LEVEL,
    },
    challenges: await challengeViews(profile, season, await getProfileSetting(profile, "quests")),
    rewards,
    finish: state.finish,
    flair: latestFlair ? flairReward(latestFlair).name : null,
    history,
    announcements,
  };
}

/**
 * Marks everything current as seen: the reveal, the rank, the level, the
 * unlocks. Called once the page has shown the moment.
 */
export async function acknowledge(profile: number, now = new Date()): Promise<void> {
  const state = await readSinState(profile);
  const { bySeason } = await totals(profile);
  const season = seasonFor(now);
  state.revealed = true;
  state.ack = {
    rank: state.peakRank,
    season: season.key,
    level: levelFor(bySeason.get(season.key) ?? 0),
    rewards: Object.keys(state.unlocked),
  };
  await writeSinState(profile, state);
}

/** Chooses an unlocked finish, or null for the plain accent. */
export async function chooseFinish(profile: number, finish: string | null): Promise<boolean> {
  const state = await readSinState(profile);
  if (finish !== null) {
    const reward = REWARDS.find((r) => r.id === finish && r.kind === "finish");
    if (!reward || !state.unlocked[finish]) return false;
  }
  state.finish = finish;
  await writeSinState(profile, state);
  return true;
}
