// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { sql, type SQL } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../db/client.js";
import { profileId } from "../auth/profileContext.js";
import { visibleItemsSql } from "../library/visibility.js";
import { cutsByVideo, touchesCut } from "../library/cuts.js";
import { collectBestBits } from "./bestBits.js";

/**
 * Moments: the library as a feed of short stretches, swiped through one at a
 * time (Channels' "Moments" view).
 *
 * A batch mixes four kinds, one moment per video:
 * - yours: the best bits (favourite chapters, fire marks, replayed stretches);
 * - chapters: a chapter of any video that has them;
 * - unseen: somewhere in the middle of a video never opened;
 * - unfinished: further on in a video left in its first few minutes.
 *
 * The client asks again as it nears the end of what it has, naming what it
 * has already shown so the next batch is new. It also re-orders what it has
 * by what you stay on and what you swipe past (lib/moments.ts); the server
 * only supplies the mix. Like Channels, watching here records nothing.
 */

export type MomentSource = "chapter" | "fire" | "replayed" | "marker" | "unseen" | "unfinished";

export type Moment = {
  itemId: number;
  title: string;
  thumbnailFile: string | null;
  durationSeconds: number | null;
  startSeconds: number;
  endSeconds: number;
  source: MomentSource;
  label: string | null;
  studio: { id: number; name: string } | null;
  performers: { id: number; name: string }[];
  tagIds: number[];
};

type Draft = Pick<Moment, "itemId" | "startSeconds" | "endSeconds" | "source" | "label">;
type Pool = "yours" | "marker" | "unseen" | "unfinished";

/** How many moments one request returns at most. */
const BATCH = 40;
/** How long a moment runs, by default and at most. */
const MOMENT_SECONDS = 30;
const MOMENT_MAX = 45;
const MOMENT_MIN = 10;
/** How many already-shown ids a request may name. */
const EXCLUDE_MAX = 400;
/** A video left before this many seconds counts as unfinished... */
const UNFINISHED_BEFORE = 300;
/** ...and has to run at least this much longer to have a later moment worth showing. */
const UNFINISHED_ROOM = 120;

/**
 * The order the pools are drawn from: your own best bits most often, since
 * they're the surest thing in the feed, with the rest between them so it
 * keeps turning up something new.
 */
const PATTERN: Pool[] = ["yours", "marker", "unseen", "yours", "unfinished", "marker", "yours", "unseen"];

/**
 * Takes from each pool in the pattern's order, skipping any that has run
 * dry, until `max` are taken or every pool is empty.
 */
export function interleave<T>(pools: Record<Pool, T[]>, max = BATCH, pattern: Pool[] = PATTERN): T[] {
  const cursor: Record<Pool, number> = { yours: 0, marker: 0, unseen: 0, unfinished: 0 };
  const out: T[] = [];
  for (let step = 0; out.length < max; step++) {
    const left = pattern.some((pool) => cursor[pool] < pools[pool].length);
    if (!left) break;
    const pool = pattern[step % pattern.length];
    if (cursor[pool] < pools[pool].length) out.push(pools[pool][cursor[pool]++]);
  }
  return out;
}

/**
 * A stretch kept to a feed-sized length: no longer than MOMENT_MAX, no
 * shorter than MOMENT_MIN, and inside the video.
 */
export function fitMoment(start: number, end: number | null, duration: number | null): [number, number] {
  let from = Math.max(0, Math.floor(start));
  let to = end == null ? from + MOMENT_SECONDS : Math.floor(end);
  to = Math.min(to, from + MOMENT_MAX);
  if (duration && duration > 0) {
    to = Math.min(to, duration);
    if (to - from < MOMENT_MIN) from = Math.max(0, Math.min(from, duration - MOMENT_MIN));
  }
  if (to - from < MOMENT_MIN) to = from + MOMENT_MIN;
  if (duration && duration > 0) to = Math.min(to, duration);
  return [from, to];
}

/**
 * Where to drop into a video nobody has opened: somewhere between a third
 * and two-thirds through, past any intro and before the end. `random` is
 * 0–1, passed in so tests can pin it.
 */
export function unseenStart(duration: number, random: number): number {
  return Math.floor(duration * (0.33 + random * 0.33));
}

function shuffle<T>(items: T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** "and mi.id not in (...)", or nothing when there is nothing to leave out. */
function notAmong(ids: number[]): SQL {
  return ids.length ? sql`and mi.id not in (${sql.join(ids.map((id) => sql`${id}`), sql`, `)})` : sql``;
}

/** Parses `?exclude=1,2,3`, keeping only sensible ids and at most EXCLUDE_MAX of them. */
export function parseExclude(raw: unknown): number[] {
  if (typeof raw !== "string" || raw === "") return [];
  const ids = raw
    .split(",")
    .slice(0, EXCLUDE_MAX)
    .map((part) => Number(part))
    .filter((id) => Number.isInteger(id) && id > 0 && id < 2 ** 31);
  return [...new Set(ids)];
}

function formatClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

async function draftMoments(profile: number, exclude: number[]): Promise<Draft[]> {
  const taken = new Set(exclude);
  const visibleVideo = sql`${visibleItemsSql("mi", profile)}
    and mi.item_type_id in (select id from media_item_types where name = 'video')
    and mi.duration_seconds > 0`;

  // Yours: one best bit per video, at random among a video's several.
  const bits = shuffle(await collectBestBits(profile));
  const yours: Draft[] = [];
  for (const bit of bits) {
    if (taken.has(bit.itemId)) continue;
    taken.add(bit.itemId);
    const [start, end] = fitMoment(bit.startSeconds, bit.endSeconds, bit.durationSeconds);
    yours.push({ itemId: bit.itemId, startSeconds: start, endSeconds: end, source: bit.source, label: bit.label });
  }

  // A chapter from any video that has them, running to the next one.
  // Random videos that have chapters first, then one chapter each, so this
  // reads a batch's worth of rows rather than every chapter in the library.
  const chapters = await db.execute<{ itemId: number; title: string; start: number; end: number | null; duration: number }>(sql`
    select mi.id as "itemId", m.title, m.start_seconds as start,
      coalesce(m.end_seconds, (
        select min(n.start_seconds) from media_item_markers n
        where n.media_item_id = mi.id and n.start_seconds > m.start_seconds
      )) as end,
      mi.duration_seconds as duration
    from media_items mi
    cross join lateral (
      select title, start_seconds, end_seconds from media_item_markers
      where media_item_id = mi.id order by random() limit 1
    ) m
    where ${visibleVideo} ${notAmong([...taken])}
    order by random()
    limit ${BATCH}
  `);
  const marker: Draft[] = [];
  for (const row of chapters.rows) {
    const itemId = Number(row.itemId);
    if (taken.has(itemId)) continue;
    const [start, end] = fitMoment(Number(row.start), row.end == null ? null : Number(row.end), Number(row.duration));
    marker.push({ itemId, startSeconds: start, endSeconds: end, source: "marker", label: row.title });
  }
  for (const draft of marker) taken.add(draft.itemId);

  // Never opened at all: no playback state for this profile.
  const neverOpened = await db.execute<{ itemId: number; duration: number }>(sql`
    select mi.id as "itemId", mi.duration_seconds as duration
    from media_items mi
    where ${visibleVideo} ${notAmong([...taken])}
      and mi.duration_seconds >= 60
      and not exists (
        select 1 from playback_states ps where ps.media_item_id = mi.id and ps.profile_id = ${profile}
      )
    order by random()
    limit ${BATCH}
  `);
  const unseen: Draft[] = neverOpened.rows.map((row) => {
    const duration = Number(row.duration);
    const [start, end] = fitMoment(unseenStart(duration, Math.random()), null, duration);
    return { itemId: Number(row.itemId), startSeconds: start, endSeconds: end, source: "unseen", label: "Never watched" };
  });
  for (const draft of unseen) taken.add(draft.itemId);

  // Left in its first few minutes: a moment from later on, past where it lost you.
  const leftEarly = await db.execute<{ itemId: number; duration: number; position: number }>(sql`
    select mi.id as "itemId", mi.duration_seconds as duration, max(ps.position_seconds) as position
    from media_items mi
    join playback_states ps on ps.media_item_id = mi.id and ps.profile_id = ${profile}
    where ${visibleVideo} ${notAmong([...taken])}
    group by mi.id, mi.duration_seconds
    having bool_and(ps.completed_at is null)
      and max(ps.position_seconds) between 1 and ${UNFINISHED_BEFORE}
      and mi.duration_seconds > max(ps.position_seconds) + ${UNFINISHED_ROOM}
    order by random()
    limit ${BATCH}
  `);
  const unfinished: Draft[] = leftEarly.rows.map((row) => {
    const duration = Number(row.duration);
    const position = Number(row.position);
    const later = Math.max(position + 60, Math.floor(duration * 0.5));
    const [start, end] = fitMoment(later, null, duration);
    return {
      itemId: Number(row.itemId),
      startSeconds: start,
      endSeconds: end,
      source: "unfinished",
      label: `You left at ${formatClock(position)}`,
    };
  });

  // Nothing the profile cut (api/cuts.ts), however it was picked.
  const cuts = await cutsByVideo(profile);
  const kept = (drafts: Draft[]) =>
    drafts.filter((draft) => !touchesCut(draft.startSeconds, draft.endSeconds, cuts.get(draft.itemId) ?? []));
  return interleave({ yours: kept(yours), marker: kept(marker), unseen: kept(unseen), unfinished: kept(unfinished) });
}

/** Titles, pictures and who and what is in each, for the feed and for its re-ranking. */
async function describe(drafts: Draft[]): Promise<Moment[]> {
  if (drafts.length === 0) return [];
  const ids = sql.join(drafts.map((draft) => sql`${draft.itemId}`), sql`, `);
  const rows = await db.execute<{
    id: number;
    title: string;
    thumbnailFile: string | null;
    durationSeconds: number | null;
    studioId: number | null;
    studioName: string | null;
    performers: { id: number; name: string }[] | null;
    tagIds: number[] | null;
  }>(sql`
    select mi.id, mi.title, mi.thumbnail_file as "thumbnailFile", mi.duration_seconds as "durationSeconds",
      s.id as "studioId", s.name as "studioName",
      (
        select json_agg(json_build_object('id', p.id, 'name', p.name) order by p.name)
        from media_item_performers mip join performers p on p.id = mip.performer_id
        where mip.media_item_id = mi.id
      ) as performers,
      (select array_agg(mit.tag_id) from media_item_tags mit where mit.media_item_id = mi.id) as "tagIds"
    from media_items mi
    left join studios s on s.id = mi.studio_id
    where mi.id in (${ids})
  `);
  const byId = new Map(rows.rows.map((row) => [Number(row.id), row]));
  return drafts.flatMap((draft) => {
    const row = byId.get(draft.itemId);
    if (!row) return [];
    return [
      {
        ...draft,
        title: row.title,
        thumbnailFile: row.thumbnailFile,
        durationSeconds: row.durationSeconds == null ? null : Number(row.durationSeconds),
        studio: row.studioId == null ? null : { id: Number(row.studioId), name: row.studioName ?? "" },
        performers: (row.performers ?? []).map((p) => ({ id: Number(p.id), name: p.name })),
        tagIds: (row.tagIds ?? []).map(Number),
      },
    ];
  });
}

export async function momentRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Querystring: { exclude?: string } }>("/api/moments", async (request) => {
    const profile = profileId(request);
    const exclude = parseExclude(request.query.exclude);
    let drafts = await draftMoments(profile, exclude);
    // Everything has been shown: start round again rather than end the feed.
    if (drafts.length === 0 && exclude.length > 0) drafts = await draftMoments(profile, []);
    return { moments: await describe(drafts) };
  });
}
