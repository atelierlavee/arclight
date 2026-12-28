// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { sql, type SQL } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../db/client.js";
import { profileId } from "../auth/profileContext.js";
import { visibleItemsSql } from "../library/visibility.js";
import { studioIdsUnder, tagIdsUnderName } from "../library/hierarchy.js";
import { pickCandidates, tasteFor } from "../library/taste.js";
import { activeMood } from "../library/tasteMoods.js";

/**
 * Channels: the library as television.
 *
 * Each channel is a lineup — a category, a performer or studio you follow,
 * your favourites — played end to end on a clock that started at EPOCH and
 * never stops. Tuning in drops you wherever that clock says the channel is,
 * part-way through a video, the way switching on a TV does. Every device
 * works it out the same way, so two screens on the same channel agree.
 *
 * The order is shuffled from the channel's key, not from the day, so a
 * lineup only changes when its videos do. Adding a video to a category
 * moves everything after it; that's a schedule change, not a fault.
 *
 * Watching a channel records nothing: no resume points, no history. Tuning in
 * at the halfway mark and drifting off would otherwise leave a trail of
 * half-watched videos in Keep watching. Opening the video from a channel
 * is how to watch it for real.
 */

/** When every channel's clock started. Fixed, so schedules don't jump on a restart. */
export const EPOCH_MS = Date.UTC(2026, 0, 1);
/** A channel plays at most this many videos, drawn from its pool by the shuffle. */
const LINEUP_MAX = 150;
/** Each kind of followed channel, at most: a dial of fifty performers is a list, not a TV. */
const FOLLOWED_MAX = 12;
/** How far ahead the guide looks, and how many programmes a row shows at most. */
const GUIDE_SECONDS = 3 * 60 * 60;
const GUIDE_MAX = 10;

type ChannelKind = "mix" | "category" | "performer" | "studio" | "tag";

type ChannelDef = {
  key: string;
  label: string;
  kind: ChannelKind;
  /** Extra condition on `mi`, on top of visible videos with a length. */
  where: SQL;
};

export type LineupItem = {
  id: number;
  title: string;
  thumbnailFile: string | null;
  durationSeconds: number;
  studio: string | null;
  performers: string[];
};

function hashString(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Fisher–Yates from a seed: the same key always gives the same order. */
export function seededShuffle<T>(items: T[], seed: string): T[] {
  let a = hashString(seed);
  const random = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Where a lineup is at `nowMs`: which video, and how far into it.
 *
 * The lineup loops, so the position is the time since the epoch modulo the
 * lineup's whole length, walked through video by video.
 */
export function onAirAt(
  durations: number[],
  nowMs: number,
): { index: number; offsetSeconds: number } | null {
  const total = durations.reduce((sum, d) => sum + d, 0);
  if (total <= 0) return null;
  let into = Math.floor((nowMs - EPOCH_MS) / 1000) % total;
  if (into < 0) into += total;
  for (let index = 0; index < durations.length; index++) {
    if (into < durations[index]) return { index, offsetSeconds: into };
    into -= durations[index];
  }
  return { index: 0, offsetSeconds: 0 };
}

/** Channel keys that were merged into another, so old links still tune in. */
const CHANNEL_ALIASES: Record<string, string> = { "top-rated": "favourites" };

/** A performer, studio or tag channel, whether or not it is followed. */
const PERFORMER_KEY = /^performer-(\d{1,9})$/;
const STUDIO_KEY = /^studio-(\d{1,9})$/;
const TAG_KEY = /^tag-(\d{1,9})$/;

function performerDef(id: number, name: string): ChannelDef {
  return {
    key: `performer-${id}`,
    label: name,
    kind: "performer",
    where: sql`exists (select 1 from media_item_performers mip where mip.media_item_id = mi.id and mip.performer_id = ${id})`,
  };
}

function studioDef(id: number, name: string): ChannelDef {
  // Following a network takes in every site under it, here as on the feed.
  return { key: `studio-${id}`, label: name, kind: "studio", where: sql`mi.studio_id in ${studioIdsUnder(id)}` };
}

/**
 * A channel that isn't on the dial: any performer, studio or tag, opened
 * from its page with "Channel". The same lineup rules, the same clock — so
 * it's on air whether or not anyone is watching, like every other channel.
 */
async function adHocDef(key: string): Promise<ChannelDef | null> {
  let match = PERFORMER_KEY.exec(key);
  if (match) {
    const rows = await db.execute<{ name: string }>(
      sql`select name from performers where id = ${Number(match[1])} and archived_at is null`,
    );
    return rows.rows[0] ? performerDef(Number(match[1]), rows.rows[0].name) : null;
  }
  match = STUDIO_KEY.exec(key);
  if (match) {
    const rows = await db.execute<{ name: string }>(sql`select name from studios where id = ${Number(match[1])}`);
    return rows.rows[0] ? studioDef(Number(match[1]), rows.rows[0].name) : null;
  }
  match = TAG_KEY.exec(key);
  if (match) {
    const rows = await db.execute<{ name: string }>(sql`select name from tags where id = ${Number(match[1])}`);
    const name = rows.rows[0]?.name;
    if (!name) return null;
    // A tag takes in the tags under it, as filtering by it does.
    return {
      key,
      label: name,
      kind: "tag",
      where: sql`exists (select 1 from media_item_tags mit where mit.media_item_id = mi.id and mit.tag_id in ${tagIdsUnderName(name)})`,
    };
  }
  return null;
}

/**
 * What a lineup plays from `nowMs` on: the rest of the current video, then
 * whatever follows, until `aheadSeconds` is covered. For the guide's rows.
 */
export function scheduleFrom(
  durations: number[],
  nowMs: number,
  aheadSeconds: number,
  max: number,
): { index: number; startsAtMs: number }[] {
  const air = onAirAt(durations, nowMs);
  if (!air) return [];
  const out: { index: number; startsAtMs: number }[] = [];
  let at = nowMs - air.offsetSeconds * 1000;
  let index = air.index;
  while (out.length < max && at < nowMs + aheadSeconds * 1000) {
    out.push({ index, startsAtMs: at });
    at += durations[index] * 1000;
    index = (index + 1) % durations.length;
  }
  return out;
}

/** Every channel this profile could tune to, before checking which have anything on. */
async function channelDefs(profile: number): Promise<ChannelDef[]> {
  const defs: ChannelDef[] = [
    // Once two channels, Favourites and Top rated. A heart on a video is now
    // five stars, so the hearts were a subset of 4★ and up; one channel
    // plays them all. "top-rated" still tunes here (CHANNEL_ALIASES).
    {
      key: "favourites",
      label: "Favourites",
      kind: "mix",
      where: sql`exists (select 1 from profile_item_state p where p.media_item_id = mi.id and p.profile_id = ${profile} and p.rating >= 4)`,
    },
    {
      key: "unwatched",
      label: "Unwatched",
      kind: "mix",
      where: sql`not exists (select 1 from playback_states ps where ps.media_item_id = mi.id and ps.profile_id = ${profile} and ps.completed_at is not null)`,
    },
  ];

  // Your taste (library/taste.ts): its best picks, once it knows you well
  // enough to have any. Left off until then rather than shown empty. While
  // a mood is on the picks follow it, and the label says which.
  const taste = await tasteFor(profile);
  const forYou = (await pickCandidates(profile, taste)).slice(0, LINEUP_MAX);
  if (forYou.length > 0) {
    const mood = await activeMood(profile);
    defs.push({ key: "for-you", label: mood ? `For you · ${mood.name}` : "For you", kind: "mix", where: sql`mi.id in ${forYou}` });
  }

  const categories = await db.execute<{ slug: string; label: string }>(
    sql`select slug, label from categories order by position, id`,
  );
  for (const category of categories.rows) {
    defs.push({ key: `category-${category.slug}`, label: category.label, kind: "category", where: sql`mi.kind = ${category.slug}` });
  }

  const performers = await db.execute<{ id: number; name: string }>(sql`
    select p.id, p.name from profile_performer_state pps
    join performers p on p.id = pps.performer_id
    where pps.profile_id = ${profile} and pps.followed_at is not null
    order by pps.followed_at desc
    limit ${FOLLOWED_MAX}
  `);
  for (const performer of performers.rows) defs.push(performerDef(Number(performer.id), performer.name));

  const studios = await db.execute<{ id: number; name: string }>(sql`
    select s.id, s.name from profile_studio_state pss
    join studios s on s.id = pss.studio_id
    where pss.profile_id = ${profile} and pss.followed_at is not null
    order by pss.followed_at desc
    limit ${FOLLOWED_MAX}
  `);
  for (const studio of studios.rows) defs.push(studioDef(Number(studio.id), studio.name));
  return defs;
}

/** The ids and lengths a channel plays, in broadcast order. */
async function lineupIds(def: ChannelDef, profile: number): Promise<{ id: number; durationSeconds: number }[]> {
  const rows = await db.execute<{ id: number; durationSeconds: number }>(sql`
    select mi.id, mi.duration_seconds as "durationSeconds"
    from media_items mi
    where ${visibleItemsSql("mi", profile)}
      and mi.item_type_id in (select id from media_item_types where name = 'video')
      and mi.duration_seconds > 0
      and ${def.where}
    order by mi.id
  `);
  const all = rows.rows.map((row) => ({ id: Number(row.id), durationSeconds: Number(row.durationSeconds) }));
  return seededShuffle(all, def.key).slice(0, LINEUP_MAX);
}

async function details(ids: number[]): Promise<Map<number, LineupItem>> {
  if (ids.length === 0) return new Map();
  const rows = await db.execute<LineupItem>(sql`
    select mi.id, mi.title, mi.thumbnail_file as "thumbnailFile", mi.duration_seconds as "durationSeconds",
      s.name as studio,
      coalesce((
        select array_agg(p.name order by p.name) from media_item_performers mip
        join performers p on p.id = mip.performer_id
        where mip.media_item_id = mi.id
      ), '{}') as performers
    from media_items mi
    left join studios s on s.id = mi.studio_id
    where mi.id in (${sql.join(ids.map((id) => sql`${id}`), sql`, `)})
  `);
  return new Map(rows.rows.map((row) => [Number(row.id), { ...row, id: Number(row.id) }]));
}

export async function channelRoutes(app: FastifyInstance): Promise<void> {
  /** The dial: every channel with something on, and what's on it right now. */
  app.get("/api/channels", async (request) => {
    const profile = profileId(request);
    const now = Date.now();
    const found: { def: ChannelDef; lineup: { id: number; durationSeconds: number }[]; air: { index: number; offsetSeconds: number } }[] = [];
    for (const def of await channelDefs(profile)) {
      const lineup = await lineupIds(def, profile);
      const air = onAirAt(lineup.map((item) => item.durationSeconds), now);
      if (air) found.push({ def, lineup, air });
    }
    // The guide's rows: what's on now and for the next few hours.
    const schedules = found.map(({ lineup }) =>
      scheduleFrom(lineup.map((item) => item.durationSeconds), now, GUIDE_SECONDS, GUIDE_MAX).map((slot) => ({
        id: lineup[slot.index].id,
        startsAtMs: slot.startsAtMs,
      })),
    );
    const byId = await details([...new Set(schedules.flat().map((slot) => slot.id))]);
    return {
      serverTime: new Date(now).toISOString(),
      channels: found.map(({ def, lineup, air }, index) => {
        const item = byId.get(lineup[air.index].id)!;
        return {
          key: def.key,
          number: index + 1,
          label: def.label,
          kind: def.kind,
          count: lineup.length,
          now: {
            id: item.id,
            title: item.title,
            thumbnailFile: item.thumbnailFile,
            remainingSeconds: item.durationSeconds - air.offsetSeconds,
          },
          schedule: schedules[index].map((slot) => {
            const scheduled = byId.get(slot.id)!;
            return {
              id: scheduled.id,
              title: scheduled.title,
              startsAt: new Date(slot.startsAtMs).toISOString(),
              durationSeconds: scheduled.durationSeconds,
            };
          }),
        };
      }),
    };
  });

  /** One channel's lineup, and where it is now. */
  app.get<{ Params: { key: string } }>("/api/channels/:key/lineup", async (request, reply) => {
    const profile = profileId(request);
    const asked = String(request.params.key).slice(0, 100);
    const key = CHANNEL_ALIASES[asked] ?? asked;
    const defs = await channelDefs(profile);
    const def = defs.find((candidate) => candidate.key === key) ?? (await adHocDef(key));
    const lineup = def ? await lineupIds(def, profile) : [];
    const now = Date.now();
    const air = onAirAt(lineup.map((item) => item.durationSeconds), now);
    // Unknown and empty look alike: nothing on that channel.
    if (!def || !air) {
      reply.code(404);
      return { error: "Not found" };
    }
    const byId = await details(lineup.map((item) => item.id));
    return {
      key: def.key,
      label: def.label,
      kind: def.kind,
      // Off the dial: opened from a performer, studio or tag page.
      onDial: defs.some((candidate) => candidate.key === def.key),
      items: lineup.map((item) => byId.get(item.id)!),
      index: air.index,
      offsetSeconds: air.offsetSeconds,
      serverTime: new Date(now).toISOString(),
    };
  });
}
