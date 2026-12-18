// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { sql, type SQL } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../db/client.js";
import { serialized } from "../auth/serialize.js";
import { profileId } from "../auth/profileContext.js";
import { getProfileSetting, setProfileSetting } from "../library/profileSettings.js";
import { visibleItemsSql } from "../library/visibility.js";
import { itemNotHidden } from "../library/profileState.js";
import { creditQuests } from "../library/sin.js";

/**
 * Weekly quests: three small goals a week, different for each profile.
 *
 * Unlike trophies, which are earned once and kept, quests rotate. The week is
 * the viewer's own (Monday to Monday in their time zone), so the browser says
 * when it started; the server picks the three, measures progress against
 * the history it already keeps, and remembers when each was done.
 *
 * Progress comes only from things that carry a time — the watch log, finish
 * times, bookmarks, chapter favourites, follows. Ratings, tiers and notes do
 * not, so those quests count against a baseline taken when the week's quests
 * were first drawn: "rate five" means five more rated than on Monday.
 *
 * Vault items count for nothing and are never suggested, the same rule as
 * the Stats page: history about a hidden video would point straight at it.
 */

const QUESTS_KEY = "quests";

/** Watching at least this much of a video in the week counts as having watched it. */
const WATCHED_SECONDS = 5 * 60;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
/** How many past weeks' outcomes are kept, for the "weeks cleared" count. */
const MAX_HISTORY = 104;

type Group = "watch" | "curate" | "moments";

type Counts = { rated: number; tiered: number; noted: number };

type Ctx = {
  profile: number;
  start: Date;
  end: Date;
  baseline: Counts;
  /** Visible videos, as raw SQL against alias `mi`. */
  visible: SQL;
};

type Suggestion = { id: number; title: string; thumbnailFile: string | null };

type QuestDef = {
  id: string;
  group: Group;
  title: string;
  description: string;
  goal: number;
  /** "minutes" when progress is time, shown as such. */
  unit?: "minutes";
  /** Whether this library can make the quest possible at all this week. */
  eligible: (ctx: Ctx) => Promise<boolean>;
  progress: (ctx: Ctx) => Promise<number>;
  /** One video that would count, for the "Try" link. */
  suggest?: (ctx: Ctx) => Promise<Suggestion | null>;
};

const isVideo = sql`mi.item_type_id in (select id from media_item_types where name = 'video')`;

async function count(query: SQL): Promise<number> {
  const result = await db.execute<{ n: number | string | null }>(query);
  return Number(result.rows[0]?.n ?? 0);
}

async function exists(query: SQL): Promise<boolean> {
  return (await count(sql`select count(*) as n from (${query} limit 1) as probe`)) > 0;
}

/**
 * A random visible video matching the condition. Random rather than the
 * first match, so a week's "Try" link isn't the same video every time the
 * page is opened — it is a nudge, not an assignment.
 */
async function suggestWhere(ctx: Ctx, where: SQL): Promise<Suggestion | null> {
  const result = await db.execute<Suggestion>(sql`
    select mi.id, mi.title, mi.thumbnail_file as "thumbnailFile"
    from media_items mi
    where ${ctx.visible} and ${isVideo} and ${where}
    order by random()
    limit 1
  `);
  return result.rows[0] ?? null;
}

/** Videos watched for at least WATCHED_SECONDS this week, as a subquery of ids. */
function watchedThisWeek(ctx: Ctx): SQL {
  return sql`(
    select wl.media_item_id from watch_log wl
    where wl.profile_id = ${ctx.profile} and wl.hour >= ${ctx.start.toISOString()} and wl.hour < ${ctx.end.toISOString()}
    group by wl.media_item_id
    having sum(wl.seconds) >= ${WATCHED_SECONDS}
  )`;
}

/** Not hidden from this profile, for history queries against alias `mi`. */
const notHidden = (ctx: Ctx) => itemNotHidden(ctx.profile, sql.raw("mi.id"));

/** No watch time logged before this week on any video of the item's studio. */
const studioUnseen = (ctx: Ctx) => sql`not exists (
  select 1 from watch_log wl2 join media_items mi2 on mi2.id = wl2.media_item_id
  where wl2.profile_id = ${ctx.profile} and wl2.hour < ${ctx.start.toISOString()} and mi2.studio_id = mi.studio_id
)`;

/** Some performer in the item that this profile had never watched before this week. */
const performerUnseen = (ctx: Ctx) => sql`exists (
  select 1 from media_item_performers mip
  where mip.media_item_id = mi.id and not exists (
    select 1 from watch_log wl2 join media_item_performers mip2 on mip2.media_item_id = wl2.media_item_id
    where wl2.profile_id = ${ctx.profile} and wl2.hour < ${ctx.start.toISOString()} and mip2.performer_id = mip.performer_id
  )
)`;

/** Added over a year before the week began and never watched before it. */
const deepCut = (ctx: Ctx) => sql`mi.created_at < ${new Date(ctx.start.getTime() - 365 * 24 * 60 * 60 * 1000).toISOString()}
  and not exists (
    select 1 from watch_log wl2
    where wl2.profile_id = ${ctx.profile} and wl2.media_item_id = mi.id and wl2.hour < ${ctx.start.toISOString()}
  )`;

/** Released ten years or more before the week. */
const throwback = (ctx: Ctx) => {
  const cutoff = new Date(ctx.start);
  cutoff.setUTCFullYear(cutoff.getUTCFullYear() - 10);
  return sql`mi.release_date is not null and mi.release_date <= ${cutoff.toISOString().slice(0, 10)}`;
};

async function currentCounts(profile: number): Promise<Counts> {
  const visible = visibleItemsSql("mi", profile);
  const result = await db.execute<{ rated: string; tiered: string; noted: string }>(sql`
    select
      count(*) filter (where pis.rating is not null) as rated,
      count(*) filter (where pis.tier is not null) as tiered,
      count(*) filter (where pis.note is not null) as noted
    from profile_item_state pis
    join media_items mi on mi.id = pis.media_item_id
    where pis.profile_id = ${profile} and ${visible} and ${isVideo}
  `);
  const row = result.rows[0];
  return { rated: Number(row?.rated ?? 0), tiered: Number(row?.tiered ?? 0), noted: Number(row?.noted ?? 0) };
}

/** Visible videos with no per-profile value in a column, for baseline quests' eligibility. */
async function visibleWithout(ctx: Ctx, column: "rating" | "tier" | "note"): Promise<number> {
  return count(sql`
    select count(*) as n from media_items mi
    left join profile_item_state pis on pis.media_item_id = mi.id and pis.profile_id = ${ctx.profile}
    where ${ctx.visible} and ${isVideo} and pis.${sql.raw(column)} is null
  `);
}

const anyVideo = (ctx: Ctx) => exists(sql`select 1 from media_items mi where ${ctx.visible} and ${isVideo}`);

/**
 * Every quest there is. Each week draws one from each group where it can,
 * so a week is never three variations on "watch more".
 */
export const QUESTS: QuestDef[] = [
  {
    id: "finish-three",
    group: "watch",
    title: "See three through",
    description: "Finish three videos this week.",
    goal: 3,
    eligible: async (ctx) =>
      (await count(sql`select count(*) as n from media_items mi where ${ctx.visible} and ${isVideo}`)) >= 3,
    progress: (ctx) =>
      count(sql`
        select count(*) as n from playback_states ps
        join media_items mi on mi.id = ps.media_item_id
        where ps.profile_id = ${ctx.profile} and ps.completed_at >= ${ctx.start.toISOString()} and ps.completed_at < ${ctx.end.toISOString()}
          and ${notHidden(ctx)}
      `),
  },
  {
    id: "new-studio",
    group: "watch",
    title: "New in town",
    description: "Watch something from a studio you've never watched before.",
    goal: 1,
    eligible: (ctx) =>
      exists(sql`select 1 from media_items mi where ${ctx.visible} and ${isVideo} and mi.studio_id is not null and ${studioUnseen(ctx)}`),
    progress: (ctx) =>
      count(sql`
        select count(distinct mi.studio_id) as n from media_items mi
        where mi.id in ${watchedThisWeek(ctx)} and mi.studio_id is not null and ${notHidden(ctx)} and ${studioUnseen(ctx)}
      `),
    suggest: (ctx) => suggestWhere(ctx, sql`mi.studio_id is not null and ${studioUnseen(ctx)}`),
  },
  {
    id: "new-face",
    group: "watch",
    title: "A new face",
    description: "Watch a performer you've never watched before.",
    goal: 1,
    eligible: (ctx) =>
      exists(sql`select 1 from media_items mi where ${ctx.visible} and ${isVideo} and ${performerUnseen(ctx)}`),
    progress: (ctx) =>
      count(sql`
        select count(*) as n from media_items mi
        where mi.id in ${watchedThisWeek(ctx)} and ${notHidden(ctx)} and ${performerUnseen(ctx)}
      `),
    suggest: (ctx) => suggestWhere(ctx, performerUnseen(ctx)),
  },
  {
    id: "deep-cut",
    group: "watch",
    title: "Deep cut",
    description: "Watch something that's sat unplayed for over a year.",
    goal: 1,
    eligible: (ctx) => exists(sql`select 1 from media_items mi where ${ctx.visible} and ${isVideo} and ${deepCut(ctx)}`),
    progress: (ctx) =>
      count(sql`
        select count(*) as n from media_items mi
        where mi.id in ${watchedThisWeek(ctx)} and ${notHidden(ctx)} and ${deepCut(ctx)}
      `),
    suggest: (ctx) => suggestWhere(ctx, deepCut(ctx)),
  },
  {
    id: "throwback",
    group: "watch",
    title: "Throwback",
    description: "Watch something released ten or more years ago.",
    goal: 1,
    eligible: (ctx) => exists(sql`select 1 from media_items mi where ${ctx.visible} and ${isVideo} and ${throwback(ctx)}`),
    progress: (ctx) =>
      count(sql`
        select count(*) as n from media_items mi
        where mi.id in ${watchedThisWeek(ctx)} and ${notHidden(ctx)} and ${throwback(ctx)}
      `),
    suggest: (ctx) => suggestWhere(ctx, throwback(ctx)),
  },
  {
    id: "long-haul",
    group: "watch",
    title: "Go the distance",
    description: "Spend three hours watching this week.",
    goal: 180,
    unit: "minutes",
    eligible: anyVideo,
    progress: async (ctx) =>
      Math.floor(
        (await count(sql`
          select coalesce(sum(wl.seconds), 0) as n from watch_log wl
          join media_items mi on mi.id = wl.media_item_id
          where wl.profile_id = ${ctx.profile} and wl.hour >= ${ctx.start.toISOString()} and wl.hour < ${ctx.end.toISOString()} and ${notHidden(ctx)}
        `)) / 60,
      ),
  },
  {
    id: "rate-five",
    group: "curate",
    title: "Critic's week",
    description: "Rate five videos you haven't rated yet.",
    goal: 5,
    eligible: async (ctx) => (await visibleWithout(ctx, "rating")) >= 5,
    progress: async (ctx) => Math.max(0, (await currentCounts(ctx.profile)).rated - ctx.baseline.rated),
    suggest: (ctx) =>
      suggestWhere(
        ctx,
        sql`not exists (select 1 from profile_item_state p2 where p2.media_item_id = mi.id and p2.profile_id = ${ctx.profile} and p2.rating is not null)
          and exists (select 1 from playback_states ps where ps.media_item_id = mi.id and ps.profile_id = ${ctx.profile} and ps.completed_at is not null)`,
      ),
  },
  {
    id: "tier-three",
    group: "curate",
    title: "Rank them",
    description: "Place three more videos in your tier list.",
    goal: 3,
    eligible: async (ctx) => (await visibleWithout(ctx, "tier")) >= 3,
    progress: async (ctx) => Math.max(0, (await currentCounts(ctx.profile)).tiered - ctx.baseline.tiered),
  },
  {
    id: "note-two",
    group: "curate",
    title: "Dear diary",
    description: "Write a note on two videos.",
    goal: 2,
    eligible: async (ctx) => (await visibleWithout(ctx, "note")) >= 2,
    progress: async (ctx) => Math.max(0, (await currentCounts(ctx.profile)).noted - ctx.baseline.noted),
  },
  {
    id: "follow-one",
    group: "curate",
    title: "Keep up",
    description: "Follow a performer or a studio you don't follow yet.",
    goal: 1,
    eligible: anyVideo,
    progress: async (ctx) =>
      (await count(sql`
        select count(*) as n from profile_performer_state
        where profile_id = ${ctx.profile} and followed_at >= ${ctx.start.toISOString()} and followed_at < ${ctx.end.toISOString()}
      `)) +
      (await count(sql`
        select count(*) as n from profile_studio_state
        where profile_id = ${ctx.profile} and followed_at >= ${ctx.start.toISOString()} and followed_at < ${ctx.end.toISOString()}
      `)),
  },
  {
    id: "bookmark-three",
    group: "moments",
    title: "Mark the spot",
    description: "Bookmark three moments.",
    goal: 3,
    eligible: anyVideo,
    progress: (ctx) =>
      count(sql`
        select count(*) as n from bookmarks b
        join media_items mi on mi.id = b.media_item_id
        where b.profile_id = ${ctx.profile} and b.created_at >= ${ctx.start.toISOString()} and b.created_at < ${ctx.end.toISOString()} and ${notHidden(ctx)}
      `),
  },
  {
    id: "chapter-two",
    group: "moments",
    title: "Best bits",
    description: "Favourite two chapters.",
    goal: 2,
    eligible: async (ctx) =>
      (await count(sql`
        select count(distinct mi.id) as n from media_items mi
        join media_item_markers m on m.media_item_id = mi.id
        where ${ctx.visible} and ${isVideo}
      `)) >= 1,
    progress: (ctx) =>
      count(sql`
        select count(*) as n from profile_chapter_favorites f
        join media_items mi on mi.id = f.media_item_id
        where f.profile_id = ${ctx.profile} and f.created_at >= ${ctx.start.toISOString()} and f.created_at < ${ctx.end.toISOString()} and ${notHidden(ctx)}
      `),
    suggest: (ctx) => suggestWhere(ctx, sql`exists (select 1 from media_item_markers m where m.media_item_id = mi.id)`),
  },
];

const BY_ID = new Map(QUESTS.map((quest) => [quest.id, quest]));
const GROUPS: Group[] = ["watch", "curate", "moments"];
const PER_WEEK = 3;

/** A small, fast, seeded generator: the same seed always draws the same quests. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashString(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * The week's three, from those this library makes possible: one per group
 * first, then any group to fill up. Seeded by profile and week, so asking
 * twice — or from a second device — draws the same three.
 */
export function pickQuests(seed: string, eligible: string[]): string[] {
  const random = mulberry32(hashString(seed));
  const pool = QUESTS.filter((quest) => eligible.includes(quest.id));
  const picks: string[] = [];
  const draw = (candidates: QuestDef[]) => {
    if (candidates.length === 0 || picks.length >= PER_WEEK) return;
    picks.push(candidates[Math.floor(random() * candidates.length)].id);
  };
  for (const group of GROUPS) draw(pool.filter((quest) => quest.group === group));
  while (picks.length < PER_WEEK) {
    const rest = pool.filter((quest) => !picks.includes(quest.id));
    if (rest.length === 0) break;
    draw(rest);
  }
  return picks;
}

/**
 * Which week to answer for. The browser sends its local Monday midnight as an
 * instant and that date as a label; without them (an old client, a sweep of
 * every route) the week is the UTC one. A start that can't be this week —
 * more than eight days back or ahead of now — is refused, or a hand-made
 * request could open a fresh week, with a fresh baseline, whenever it liked.
 */
export function weekWindow(
  query: { start?: unknown; week?: unknown },
  now: Date,
): { start: Date; week: string } | null {
  if (query.start === undefined && query.week === undefined) {
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
    return { start, week: start.toISOString().slice(0, 10) };
  }
  if (typeof query.start !== "string" || typeof query.week !== "string") return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(query.week)) return null;
  const start = new Date(query.start);
  if (Number.isNaN(start.getTime())) return null;
  const age = now.getTime() - start.getTime();
  // Up to a day ahead covers the time zones east of UTC on Monday morning.
  if (age < -24 * 60 * 60 * 1000 || age > WEEK_MS + 24 * 60 * 60 * 1000) return null;
  return { start, week: query.week };
}

type Stored = {
  week: string;
  start: string;
  picks: string[];
  baseline: Counts;
  completed: Record<string, string>;
  /** Weeks with every quest done, newest last. */
  cleared: string[];
};

function readStored(value: unknown): Stored | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Partial<Stored>;
  if (typeof v.week !== "string" || typeof v.start !== "string" || !Array.isArray(v.picks)) return null;
  const baseline = v.baseline ?? { rated: 0, tiered: 0, noted: 0 };
  return {
    week: v.week,
    start: v.start,
    picks: v.picks.filter((id): id is string => typeof id === "string" && BY_ID.has(id)),
    baseline: {
      rated: Number(baseline.rated) || 0,
      tiered: Number(baseline.tiered) || 0,
      noted: Number(baseline.noted) || 0,
    },
    completed:
      v.completed && typeof v.completed === "object"
        ? Object.fromEntries(Object.entries(v.completed).filter(([, at]) => typeof at === "string"))
        : {},
    cleared: Array.isArray(v.cleared) ? v.cleared.filter((week) => typeof week === "string") : [],
  };
}

export type QuestView = {
  id: string;
  title: string;
  description: string;
  goal: number;
  progress: number;
  unit: "count" | "minutes";
  completedAt: string | null;
  suggestion: Suggestion | null;
};

export async function questRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Querystring: { start?: string; week?: string } }>("/api/quests", async (request, reply) => {
    const now = new Date();
    const window = weekWindow(request.query ?? {}, now);
    if (!window) {
      reply.code(400);
      return { error: "start must be this week's start as an ISO time, with week as its date" };
    }
    const profile = profileId(request);

    // One at a time per profile: two tabs opening a new week together would
    // otherwise both draw it, and both announce the same completion.
    return serialized(`quests:${profile}`, async () => {
      let stored = readStored(await getProfileSetting(profile, QUESTS_KEY));
      const visible = visibleItemsSql("mi", profile);

      if (!stored || stored.week !== window.week) {
        // The outgoing week's completions are about to be forgotten; pay its
        // sin first (library/sin.ts), or a week with one or two quests done
        // and never synced since would earn nothing.
        if (stored) await creditQuests(profile, stored);
        const baseline = await currentCounts(profile);
        const ctx: Ctx = { profile, start: window.start, end: new Date(window.start.getTime() + WEEK_MS), baseline, visible };
        const eligible: string[] = [];
        for (const quest of QUESTS) if (await quest.eligible(ctx)) eligible.push(quest.id);
        stored = {
          week: window.week,
          start: window.start.toISOString(),
          picks: pickQuests(`${profile}:${window.week}`, eligible),
          baseline,
          completed: {},
          cleared: stored?.cleared ?? [],
        };
      }

      const start = new Date(stored.start);
      const ctx: Ctx = { profile, start, end: new Date(start.getTime() + WEEK_MS), baseline: stored.baseline, visible };
      const fresh: string[] = [];
      const quests: QuestView[] = [];
      for (const id of stored.picks) {
        const quest = BY_ID.get(id)!;
        const progress = Math.min(quest.goal, await quest.progress(ctx));
        // Once done, done: undoing a rating later in the week doesn't take it back.
        if (progress >= quest.goal && !stored.completed[id]) {
          stored.completed[id] = now.toISOString();
          fresh.push(id);
        }
        const completedAt = stored.completed[id] ?? null;
        quests.push({
          id,
          title: quest.title,
          description: quest.description,
          goal: quest.goal,
          progress: completedAt ? quest.goal : progress,
          unit: quest.unit ?? "count",
          completedAt,
          // A finished quest needs no nudge.
          suggestion: !completedAt && quest.suggest ? await quest.suggest(ctx) : null,
        });
      }

      const allDone = quests.length > 0 && quests.every((quest) => quest.completedAt);
      if (allDone && !stored.cleared.includes(stored.week)) {
        stored.cleared = [...stored.cleared, stored.week].slice(-MAX_HISTORY);
      }
      await setProfileSetting(profile, QUESTS_KEY, stored);

      return {
        week: stored.week,
        start: stored.start,
        ends: ctx.end.toISOString(),
        quests,
        // Completed by this very request: the one that sees it first is the
        // one that announces it, so a toast fires once across devices.
        fresh,
        weeksCleared: stored.cleared.length,
      };
    });
  });
}
