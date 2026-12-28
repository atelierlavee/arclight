// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { sql, type SQL } from "drizzle-orm";
import { db } from "../db/client.js";
import { vectorsReady } from "../ai/vectorStore.js";
import { EMBED_MODEL } from "../ai/ollama.js";
import { IMAGE_MODEL } from "../ai/clip.js";
import { visibleItemsSql } from "./visibility.js";
import { activeMood, moodModel } from "./tasteMoods.js";

/**
 * The taste engine: one private picture of what a profile likes, learned from
 * what it does rather than from anything it fills in.
 *
 * What it learns from, per video (only what happened since the profile's last
 * reset, except ratings, which are deliberate and undated):
 *
 *   rating      5★ strongly for, 1–2★ against
 *   "o"s        the strongest thing you can say about a video
 *   fire marks  "this is hot" — and *what is on screen* at that second
 *   finishing   played to the end, and played again
 *   replays     stretches rewatched (the seek bar's heat map)
 *   bailing     opened and left within a couple of minutes: a little against
 *   Not for me  strongly against, and never suggested again
 *
 * Behaviour fades with age (half-life HALF_LIFE_DAYS), so it follows a mood
 * that shifts over months; ratings do not fade.
 *
 * What it scores each video on, then blends:
 *
 *   people      how much you go for its muses, its studio and its tags —
 *               consistency over volume, and tags everyone has count less
 *   meaning     its text vector against the centre of what you like
 *               (the vectors "More like this" already stores)
 *   picture     its frames against what was on screen at your fire marks
 *               (the vectors visual search already stores)
 *
 * Each part is turned into a percentile among all videos before blending, so
 * no part drowns another out for being on a different scale, and a video
 * missing a part (no vectors yet) is judged on the rest.
 *
 * Everything is computed from tables the app already keeps; nothing is
 * stored but "Not for me", the reset time and the moods. One model per
 * profile is kept in memory and rebuilt when the profile's signals change.
 *
 * Moods (library/tasteMoods.ts) sit on top: while one is on, pickCandidates
 * keeps only what fits it, and each mood learns from what happened while it
 * was on, with the same signals and parts as here.
 */

const HALF_LIFE_DAYS = 120;
/** Below this many videos you have shown a liking for, there is nothing to go on. */
export const MIN_LIKED = 3;
const PART_WEIGHTS = { people: 0.45, meaning: 0.3, picture: 0.25 } as const;
/**
 * How long a built model is trusted without even checking the signals again:
 * a few seconds, so a page asking several times at once checks once. Off
 * under tests, which change ratings and history between one call and the next.
 */
const FRESH_MS = process.env.VITEST ? 0 : 5_000;
/** What an already-loved video's score is multiplied by when picking. */
const FAMILIAR = 0.8;
/** Fire marks the picture part looks at, newest first. */
const FIRE_FRAMES = 300;

export type Reason =
  | { kind: "muse"; name: string }
  | { kind: "tag"; name: string }
  | { kind: "studio"; name: string }
  | { kind: "picture" }
  | { kind: "like"; title: string }
  | { kind: "taste" };

export type TasteModel = {
  ready: boolean;
  /** 0–1 for every visible video, higher is more your thing. */
  scores: Map<number, number>;
  /** How much each video was liked or not, from what you did with it. */
  weights: Map<number, number>;
  dismissed: Set<number>;
  muses: Affinity[];
  tags: Affinity[];
  studios: Affinity[];
  parts: { meaning: boolean; picture: boolean };
  signals: { rated: number; os: number; fired: number; finished: number; dismissed: number };
  /** Internals the reasons are drawn from. */
  detail: Map<number, Detail>;
  likedVectors: { id: number; title: string; vector: number[] }[];
  /** Who and what is in every visible video, kept for the moods (library/tasteMoods.ts). */
  library: LibraryIndex | null;
};

export type Affinity = { id: number; name: string; score: number };
type Named = { id: number; name: string };

/** Every visible video and who and what is in it, read once per model. */
export type LibraryIndex = {
  visible: Set<number>;
  studioOf: Map<number, Named | null>;
  castOf: Map<number, Named[]>;
  tagsOf: Map<number, Named[]>;
  durationOf: Map<number, number | null>;
  /** 0–1: how rare a tag is in the library; tags everyone has say little. */
  rarity: (tagId: number) => number;
};
type Detail = {
  people: number | null;
  meaning: number | null;
  picture: number | null;
  bestMuse: Affinity | null;
  bestTag: Affinity | null;
  studio: Affinity | null;
};

export type Signal = {
  rating: number | null;
  os: number;
  fires: number;
  finished: boolean;
  plays: number;
  replays: number;
  seconds: number;
  duration: number | null;
  last: Date | null;
  dismissed: boolean;
};

const cache = new Map<number, { model: TasteModel; signature: string; checkedAt: number }>();

/** Forgets a profile's model, so the next read rebuilds it (feedback, reset, tests). */
export function forgetTaste(profile?: number): void {
  if (profile === undefined) cache.clear();
  else cache.delete(profile);
}

/** The profile's taste, rebuilt only when something it learns from changed. */
export async function tasteFor(profile: number): Promise<TasteModel> {
  const held = cache.get(profile);
  if (held && Date.now() - held.checkedAt < FRESH_MS) return held.model;
  const signature = await signatureOf(profile);
  if (held && held.signature === signature) {
    held.checkedAt = Date.now();
    return held.model;
  }
  const model = await buildModel(profile);
  cache.set(profile, { model, signature, checkedAt: Date.now() });
  return model;
}

/** A cheap fingerprint of everything the model reads, to know when to rebuild. */
async function signatureOf(profile: number): Promise<string> {
  const { rows } = await db.execute<{ s: string }>(sql`
    select concat_ws(':',
      (select coalesce(max(id), 0) from fire_marks where profile_id = ${profile}),
      (select count(*) from fire_marks where profile_id = ${profile}),
      (select coalesce(max(id), 0) from o_events where profile_id = ${profile}),
      (select count(*) from o_events where profile_id = ${profile}),
      (select coalesce(sum(seconds), 0) from watch_log where profile_id = ${profile}),
      (select coalesce(sum(play_count), 0) || '/' || count(completed_at) from playback_states where profile_id = ${profile}),
      (select coalesce(sum(coalesce(rating, 0) * 7919 + media_item_id), 0) from profile_item_state where profile_id = ${profile} and rating is not null),
      (select count(*) || '/' || coalesce(max(extract(epoch from created_at)), 0) from profile_taste_dismissals where profile_id = ${profile}),
      (select coalesce(extract(epoch from reset_at), 0) from profile_taste where profile_id = ${profile}),
      (select count(*) from media_items),
      (select coalesce(max(embedded_at)::text, '') from media_item_embeddings)
    ) as s
  `);
  return rows[0]?.s ?? "";
}

export async function resetAt(profile: number): Promise<Date> {
  const { rows } = await db.execute<{ reset_at: Date }>(
    sql`select reset_at from profile_taste where profile_id = ${profile}`,
  );
  return rows[0]?.reset_at ? new Date(rows[0].reset_at) : new Date(0);
}

/**
 * The condition that a dated row fell inside one of a mood's periods. Watch
 * time is logged by the hour, so for it the period's start is rounded down
 * to the hour too, or the first hour of a mood would never count.
 */
function inMood(profile: number, moodId: number | null, column: string, hourly = false): SQL {
  if (moodId === null) return sql`true`;
  const start = hourly ? sql`date_trunc('hour', tmp.started_at)` : sql`tmp.started_at`;
  return sql`exists (select 1 from taste_mood_periods tmp
    where tmp.profile_id = ${profile} and tmp.mood_id = ${moodId}
    and ${sql.raw(column)} >= ${start} and ${sql.raw(column)} < coalesce(tmp.ended_at, now()))`;
}

/**
 * Every video this profile has done something with, and what.
 *
 * With a mood, only what happened while that mood was on, and only that
 * mood's "Not for me". Ratings carry no date, so they say nothing about a
 * mood and are left to the overall taste.
 */
export async function readSignals(profile: number, since: Date, moodId: number | null = null): Promise<Map<number, Signal>> {
  const out = new Map<number, Signal>();
  const at = (id: number): Signal => {
    let s = out.get(id);
    if (!s) {
      s = { rating: null, os: 0, fires: 0, finished: false, plays: 0, replays: 0, seconds: 0, duration: null, last: null, dismissed: false };
      out.set(id, s);
    }
    return s;
  };
  const later = (s: Signal, when: Date | string | null) => {
    if (!when) return;
    const d = new Date(when);
    if (!s.last || d > s.last) s.last = d;
  };

  const [rated, os, fires, watched, played, heat, dismissed] = await Promise.all([
    moodId === null
      ? db.execute<{ id: number; rating: number }>(sql`
          select media_item_id as id, rating from profile_item_state
          where profile_id = ${profile} and rating is not null`)
      : { rows: [] as { id: number; rating: number }[] },
    db.execute<{ id: number; n: number; last: Date }>(sql`
      select media_item_id as id, count(*)::int as n, max(created_at) as last from o_events
      where profile_id = ${profile} and created_at > ${since} and ${inMood(profile, moodId, "o_events.created_at")} group by 1`),
    db.execute<{ id: number; n: number; last: Date }>(sql`
      select media_item_id as id, count(*)::int as n, max(created_at) as last from fire_marks
      where profile_id = ${profile} and created_at > ${since} and ${inMood(profile, moodId, "fire_marks.created_at")} group by 1`),
    db.execute<{ id: number; secs: number; last: Date }>(sql`
      select media_item_id as id, sum(seconds)::int as secs, max(hour) as last from watch_log
      where profile_id = ${profile} and hour > ${since} and ${inMood(profile, moodId, "watch_log.hour", true)} group by 1`),
    db.execute<{ id: number; completed: Date | null; plays: number; updated: Date }>(sql`
      select media_item_id as id, completed_at as completed, play_count as plays, updated_at as updated
      from playback_states where profile_id = ${profile} and updated_at > ${since}
      and ${inMood(profile, moodId, "playback_states.updated_at")}`),
    db.execute<{ id: number; replays: number }>(sql`
      select media_item_id as id, sum(greatest(count - 1, 0))::int as replays from playback_heatmap
      where profile_id = ${profile} group by 1`),
    db.execute<{ id: number }>(sql`
      select media_item_id as id from profile_taste_dismissals where profile_id = ${profile}
      and ${moodId === null ? sql`mood_id is null` : sql`mood_id = ${moodId}`}`),
  ]);

  for (const r of rated.rows) at(r.id).rating = r.rating;
  for (const r of os.rows) {
    const s = at(r.id);
    s.os = r.n;
    later(s, r.last);
  }
  for (const r of fires.rows) {
    const s = at(r.id);
    s.fires = r.n;
    later(s, r.last);
  }
  for (const r of watched.rows) {
    const s = at(r.id);
    s.seconds = r.secs;
    later(s, r.last);
  }
  for (const r of played.rows) {
    const s = at(r.id);
    s.finished = r.completed !== null;
    s.plays = r.plays;
    later(s, r.updated);
  }
  // Replays carry no date: they only count for videos watched since the reset.
  for (const r of heat.rows) {
    const s = out.get(r.id);
    if (s && s.seconds > 0) s.replays = r.replays;
  }
  for (const r of dismissed.rows) at(r.id).dismissed = true;

  if (out.size > 0) {
    const ids = [...out.keys()];
    const { rows } = await db.execute<{ id: number; duration: number | null }>(
      sql`select id, duration_seconds as duration from media_items where id in ${ids}`,
    );
    for (const r of rows) {
      const s = out.get(r.id);
      if (s) s.duration = r.duration;
    }
  }
  return out;
}

const RATING_WEIGHT: Record<number, number> = { 5: 1, 4: 0.6, 3: 0.1, 2: -0.5, 1: -1 };

/** How much a video was liked (positive) or not (negative), from what was done with it. */
export function weightOf(s: Signal, now = Date.now()): number {
  if (s.dismissed) return -1.5;
  let behaviour = 0;
  if (s.os > 0) behaviour += 0.7 + 0.15 * (Math.min(s.os, 4) - 1);
  if (s.fires > 0) behaviour += 0.5 + 0.1 * Math.min(s.fires - 1, 5);
  if (s.finished || s.plays > 0) behaviour += 0.3 + 0.1 * Math.min(Math.max(s.plays - 1, 0), 4);
  behaviour += 0.05 * Math.min(s.replays, 6);
  // Opened and left early: no finish, no mark, no rating, and long enough
  // that two minutes was a choice rather than the whole thing.
  const bailed =
    s.seconds > 0 &&
    s.seconds < 150 &&
    !s.finished &&
    s.fires === 0 &&
    s.os === 0 &&
    s.rating === null &&
    (s.duration ?? 0) > 600 &&
    s.last !== null &&
    now - s.last.getTime() > 86_400_000;
  if (bailed) behaviour -= 0.4;
  if (s.last) {
    const days = (now - s.last.getTime()) / 86_400_000;
    behaviour *= Math.max(0.25, 0.5 ** (days / HALF_LIFE_DAYS));
  }
  const rating = s.rating !== null ? (RATING_WEIGHT[s.rating] ?? 0) : 0;
  return Math.max(-2, Math.min(3, behaviour + rating));
}

function parseVector(text: string): number[] {
  return text.slice(1, -1).split(",").map(Number);
}

function normalise(v: number[]): number[] | null {
  const n = Math.sqrt(v.reduce((sum, x) => sum + x * x, 0));
  return n > 0 ? v.map((x) => x / n) : null;
}

function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na > 0 && nb > 0 ? dot / Math.sqrt(na * nb) : 0;
}

/** Each value's rank among the others, as 0–1 (ties share the middle). */
export function percentiles(values: Map<number, number>): Map<number, number> {
  const sorted = [...values.entries()].sort((a, b) => a[1] - b[1]);
  const out = new Map<number, number>();
  const n = sorted.length;
  let i = 0;
  while (i < n) {
    let j = i;
    while (j + 1 < n && sorted[j + 1][1] === sorted[i][1]) j++;
    const rank = n === 1 ? 1 : (i + j) / 2 / (n - 1);
    for (let k = i; k <= j; k++) out.set(sorted[k][0], rank);
    i = j + 1;
  }
  return out;
}

async function buildModel(profile: number): Promise<TasteModel> {
  const now = Date.now();
  const since = await resetAt(profile);
  const signals = await readSignals(profile, since);

  const weights = weightsOf(signals, now);
  const liked = [...weights.entries()].filter(([, w]) => w > 0.25).map(([id]) => id);
  const dismissed = new Set([...signals].filter(([, s]) => s.dismissed).map(([id]) => id));
  const counts = {
    rated: [...signals.values()].filter((s) => s.rating !== null).length,
    os: [...signals.values()].filter((s) => s.os > 0).length,
    fired: [...signals.values()].filter((s) => s.fires > 0).length,
    finished: [...signals.values()].filter((s) => s.finished).length,
    dismissed: dismissed.size,
  };

  const empty: TasteModel = {
    ready: false,
    scores: new Map(),
    weights,
    dismissed,
    muses: [],
    tags: [],
    studios: [],
    parts: { meaning: false, picture: false },
    signals: counts,
    detail: new Map(),
    likedVectors: [],
    library: null,
  };
  if (liked.length < MIN_LIKED) return empty;

  const library = await readLibrary(profile, weights);
  const { visible } = library;

  // Part 1, people: the muse you go for most, the studio, the best few tags.
  const people = peopleScores(library, weights);
  const detail = people.detail;

  // Part 2, meaning: the text vectors "More like this" uses.
  const { raw: meaningRaw, likedVectors } = await meaningScores(weights, visible);

  // Part 3, picture: what was on screen at your fire marks.
  const pictureRaw = new Map<number, number>();
  if (vectorsReady()) {
    const { rows } = await db.execute<{ v: string }>(sql`
      select v from (
        select distinct on (f.id) f.created_at, fe.embedding::text as v
        from fire_marks f
        join video_frame_embeddings fe on fe.media_item_id = f.media_item_id and fe.model = ${IMAGE_MODEL}
        where f.profile_id = ${profile} and f.created_at > ${since}
        order by f.id, abs(fe.at_seconds - f.position_seconds)
      ) nearest order by created_at desc limit ${FIRE_FRAMES}`);
    if (rows.length >= 2) {
      const sum = new Array<number>(parseVector(rows[0].v).length).fill(0);
      for (const r of rows) {
        const v = parseVector(r.v);
        for (let i = 0; i < v.length; i++) sum[i] += v[i];
      }
      const target = normalise(sum);
      if (target) {
        const literal = `[${target.join(",")}]`;
        const { rows: sims } = await db.execute<{ id: number; sim: number }>(sql`
          select media_item_id as id, max(1 - (embedding <=> ${literal}::vector)) as sim
          from video_frame_embeddings where model = ${IMAGE_MODEL} group by 1`);
        for (const r of sims) if (visible.has(r.id)) pictureRaw.set(r.id, Number(r.sim));
      }
    }
  }

  const peoplePct = percentiles(people.raw);
  const meaning = percentiles(meaningRaw);
  const picture = percentiles(pictureRaw);
  const scores = new Map<number, number>();
  for (const id of visible) {
    const d = detail.get(id)!;
    d.people = peoplePct.get(id) ?? null;
    d.meaning = meaning.get(id) ?? null;
    d.picture = picture.get(id) ?? null;
    let sum = 0;
    let weight = 0;
    for (const [part, value] of [
      ["people", d.people],
      ["meaning", d.meaning],
      ["picture", d.picture],
    ] as const) {
      if (value === null) continue;
      sum += PART_WEIGHTS[part] * value;
      weight += PART_WEIGHTS[part];
    }
    scores.set(id, weight > 0 ? sum / weight : 0);
  }

  return {
    ready: true,
    scores,
    weights,
    dismissed,
    muses: topAffinities(people.muses, 8),
    tags: topAffinities(people.tags, 10),
    studios: topAffinities(people.studios, 5),
    parts: { meaning: meaningRaw.size > 0, picture: pictureRaw.size > 0 },
    signals: counts,
    detail,
    likedVectors,
    library,
  };
}

/** How much each video was liked or not, leaving out the ones that say nothing. */
export function weightsOf(signals: Map<number, Signal>, now = Date.now()): Map<number, number> {
  const weights = new Map<number, number>();
  for (const [id, s] of signals) {
    const w = weightOf(s, now);
    if (w !== 0) weights.set(id, w);
  }
  return weights;
}

/** Every visible video, who and what is in it, and how rare each tag is. */
async function readLibrary(profile: number, weights: Map<number, number>): Promise<LibraryIndex> {
  const [videos, cast, tagged] = await Promise.all([
    db.execute<{ id: number; studio_id: number | null; studio: string | null; duration: number | null }>(sql`
      select mi.id, mi.studio_id, s.name as studio, mi.duration_seconds as duration from media_items mi
      join media_item_types t on t.id = mi.item_type_id and t.name = 'video'
      left join studios s on s.id = mi.studio_id
      where ${visibleItemsSql("mi", profile)}`),
    db.execute<{ item: number; id: number; name: string }>(sql`
      select mip.media_item_id as item, p.id, p.name from media_item_performers mip
      join performers p on p.id = mip.performer_id`),
    db.execute<{ item: number; id: number; name: string }>(sql`
      select mit.media_item_id as item, t.id, t.name from media_item_tags mit
      join tags t on t.id = mit.tag_id`),
  ]);
  const visible = new Set(videos.rows.map((v) => v.id));
  const durationOf = new Map(videos.rows.map((v) => [v.id, v.duration]));
  const studioOf = new Map(videos.rows.map((v) => [v.id, v.studio_id !== null ? { id: v.studio_id, name: v.studio ?? "" } : null]));
  // A video you reacted to that is no longer visible still says something about you.
  const missingStudios = [...weights.keys()].filter((id) => !studioOf.has(id));
  if (missingStudios.length > 0) {
    const { rows } = await db.execute<{ id: number; studio_id: number | null; studio: string | null }>(sql`
      select mi.id, mi.studio_id, s.name as studio from media_items mi
      left join studios s on s.id = mi.studio_id where mi.id in ${missingStudios}`);
    for (const r of rows) studioOf.set(r.id, r.studio_id !== null ? { id: r.studio_id, name: r.studio ?? "" } : null);
  }
  const group = (rows: { item: number; id: number; name: string }[]) => {
    const byItem = new Map<number, Named[]>();
    for (const r of rows) {
      const list = byItem.get(r.item) ?? [];
      list.push({ id: r.id, name: r.name });
      byItem.set(r.item, list);
    }
    return byItem;
  };
  const castOf = group(cast.rows);
  const tagsOf = group(tagged.rows);
  // Tags everyone has say little: weighted by how rare they are in the library.
  const tagDf = new Map<number, number>();
  for (const id of visible) for (const t of tagsOf.get(id) ?? []) tagDf.set(t.id, (tagDf.get(t.id) ?? 0) + 1);
  const total = Math.max(visible.size, 2);
  const rarity = (tagId: number) => Math.log((total + 1) / ((tagDf.get(tagId) ?? 0) + 1)) / Math.log(total + 1);
  return { visible, studioOf, castOf, tagsOf, durationOf, rarity };
}

/**
 * How much you go for each muse, studio or tag: the weights of the videos
 * they are in, over the square root of how many — so ten loved scenes of one
 * muse beat one loved scene each of ten, but not by tenfold.
 */
export function affinity(weights: Map<number, number>, pick: (id: number) => Named[]): Map<number, Affinity> {
  const sum = new Map<number, { name: string; total: number; n: number }>();
  for (const [item, w] of weights) {
    for (const e of pick(item)) {
      const a = sum.get(e.id) ?? { name: e.name, total: 0, n: 0 };
      a.total += w;
      a.n += 1;
      sum.set(e.id, a);
    }
  }
  const out = new Map<number, Affinity>();
  for (const [id, a] of sum) out.set(id, { id, name: a.name, score: a.total / Math.sqrt(a.n) });
  return out;
}

export function topAffinities(aff: Map<number, Affinity>, n: number): Affinity[] {
  return [...aff.values()].filter((a) => a.score > 0).sort((a, b) => b.score - a.score).slice(0, n);
}

/**
 * The people part for every visible video: the muse you go for most, the
 * studio and the best few tags, from these weights.
 */
export function peopleScores(library: LibraryIndex, weights: Map<number, number>) {
  const { visible, castOf, studioOf, tagsOf, rarity } = library;
  const muses = affinity(weights, (id) => castOf.get(id) ?? []);
  const studios = affinity(weights, (id) => {
    const s = studioOf.get(id);
    return s ? [s] : [];
  });
  const tags = new Map(
    [...affinity(weights, (id) => tagsOf.get(id) ?? [])].map(([id, a]) => [id, { ...a, score: a.score * rarity(id) }]),
  );
  const raw = new Map<number, number>();
  const detail = new Map<number, Detail>();
  for (const id of visible) {
    const cast = (castOf.get(id) ?? []).map((p) => muses.get(p.id)).filter((a): a is Affinity => !!a);
    const bestMuse = cast.sort((a, b) => b.score - a.score)[0] ?? null;
    const s = studioOf.get(id);
    const studio = s ? (studios.get(s.id) ?? null) : null;
    const tagScores = (tagsOf.get(id) ?? [])
      .map((t) => tags.get(t.id))
      .filter((a): a is Affinity => !!a)
      .sort((a, b) => b.score - a.score);
    const topTags = tagScores.slice(0, 3);
    const tagMean = topTags.length ? topTags.reduce((sum, a) => sum + a.score, 0) / 3 : 0;
    raw.set(id, 0.5 * (bestMuse?.score ?? 0) + 0.2 * (studio?.score ?? 0) + 0.3 * tagMean);
    detail.set(id, { people: null, meaning: null, picture: null, bestMuse, bestTag: tagScores[0] ?? null, studio });
  }
  return { raw, detail, muses, studios, tags };
}

/**
 * The meaning part: every visible video's text vector against the centre of
 * what these weights like. Empty until at least two liked videos have vectors.
 */
export async function meaningScores(
  weights: Map<number, number>,
  visible: Set<number>,
): Promise<{ raw: Map<number, number>; likedVectors: TasteModel["likedVectors"] }> {
  const raw = new Map<number, number>();
  const likedVectors: TasteModel["likedVectors"] = [];
  const ids = [...weights.keys()];
  if (!vectorsReady() || ids.length === 0) return { raw, likedVectors };
  const { rows } = await db.execute<{ id: number; v: string; title: string }>(sql`
    select e.media_item_id as id, e.embedding::text as v, mi.title from media_item_embeddings e
    join media_items mi on mi.id = e.media_item_id
    where e.model = ${EMBED_MODEL} and e.media_item_id in ${ids}`);
  let centre: number[] | null = null;
  for (const r of rows) {
    const w = weights.get(r.id) ?? 0;
    const v = parseVector(r.v);
    // Dislikes push away, but only half as hard: one bad night shouldn't
    // throw the whole picture.
    const k = w > 0 ? w : w * 0.5;
    if (!centre) centre = new Array(v.length).fill(0);
    for (let i = 0; i < v.length; i++) centre[i] += k * v[i];
    if (w > 0.25) likedVectors.push({ id: r.id, title: r.title, vector: v });
  }
  const target = centre ? normalise(centre) : null;
  if (target && likedVectors.length >= 2) {
    const literal = `[${target.join(",")}]`;
    const { rows: sims } = await db.execute<{ id: number; sim: number }>(sql`
      select media_item_id as id, 1 - (embedding <=> ${literal}::vector) as sim
      from media_item_embeddings where model = ${EMBED_MODEL}`);
    for (const r of sims) if (visible.has(r.id)) raw.set(r.id, Number(r.sim));
  }
  return { raw, likedVectors };
}

/** Why a video was picked: whichever part of it is most yours. */
export async function reasonFor(model: TasteModel, id: number): Promise<Reason> {
  const d = model.detail.get(id);
  if (!d) return { kind: "taste" };
  const options: { value: number; reason: () => Promise<Reason> | Reason }[] = [];
  if (d.picture !== null && d.picture > 0.85) {
    options.push({ value: PART_WEIGHTS.picture * d.picture + 0.05, reason: () => ({ kind: "picture" }) });
  }
  if (d.meaning !== null && model.likedVectors.length > 0) {
    options.push({
      value: PART_WEIGHTS.meaning * d.meaning,
      reason: async () => {
        const nearest = await nearestLiked(model, id);
        return nearest ? { kind: "like", title: nearest } : { kind: "taste" };
      },
    });
  }
  if (d.people !== null) {
    const people = PART_WEIGHTS.people * d.people;
    const strongest = [
      d.bestMuse && { score: d.bestMuse.score, reason: { kind: "muse", name: d.bestMuse.name } as Reason },
      d.bestTag && { score: d.bestTag.score * 1.5, reason: { kind: "tag", name: d.bestTag.name } as Reason },
      d.studio && { score: d.studio.score * 0.8, reason: { kind: "studio", name: d.studio.name } as Reason },
    ]
      .filter((x): x is { score: number; reason: Reason } => !!x && x.score > 0)
      .sort((a, b) => b.score - a.score)[0];
    if (strongest) options.push({ value: people, reason: () => strongest.reason });
  }
  const best = options.sort((a, b) => b.value - a.value)[0];
  return best ? await best.reason() : { kind: "taste" };
}

/** The liked video whose meaning is closest to this one. */
async function nearestLiked(model: TasteModel, id: number): Promise<string | null> {
  const { rows } = await db.execute<{ v: string }>(
    sql`select embedding::text as v from media_item_embeddings where media_item_id = ${id} and model = ${EMBED_MODEL}`,
  );
  if (!rows[0]) return null;
  const v = parseVector(rows[0].v);
  let best: { title: string; sim: number } | null = null;
  for (const liked of model.likedVectors) {
    if (liked.id === id) continue;
    const sim = cosine(v, liked.vector);
    if (!best || sim > best.sim) best = { title: liked.title, sim };
  }
  return best && best.sim > 0.5 ? best.title : null;
}

/**
 * The videos to suggest, best first: not dismissed, not rated down, not
 * already under way (Keep watching has those), and not finished lately.
 *
 * While a mood is on (library/tasteMoods.ts) only videos that fit it are
 * left, ranked by your taste and the mood together, so every place that
 * picks from here follows tonight's mood without knowing about it. When
 * nothing fits the answer is empty, never a quiet fall back to the rest.
 */
export async function pickCandidates(profile: number, model: TasteModel): Promise<number[]> {
  if (!model.ready) return [];
  const { rows } = await db.execute<{ id: number }>(sql`
    select ps.media_item_id as id from playback_states ps
    where ps.profile_id = ${profile} and (
      (ps.completed_at is not null and ps.completed_at > now() - interval '21 days')
      or (ps.completed_at is null and ps.position_seconds > 15)
    )
    union
    select media_item_id from profile_item_state where profile_id = ${profile} and rating is not null and rating <= 2
    union
    select media_item_id from watch_log where profile_id = ${profile} and hour > now() - interval '3 days'`);
  const skip = new Set(rows.map((r) => r.id));
  const mood = await activeMood(profile);
  const fit = mood ? await moodModel(profile, mood, model) : null;
  // Videos you already love are fair to suggest again, but they score high
  // on their own account; a handicap lets what you haven't found yet lead.
  const rank = (id: number, score: number) => ((model.weights.get(id) ?? 0) > 0.25 ? score * FAMILIAR : score);
  return [...model.scores.entries()]
    .filter(([id]) => !skip.has(id) && !model.dismissed.has(id))
    .filter(([id]) => !fit || (fit.fits.has(id) && !fit.dismissed.has(id)))
    .map(([id, score]) => [id, rank(id, fit ? fit.blend(id, score) : score)] as const)
    .sort((a, b) => b[1] - a[1] || a[0] - b[0])
    .map(([id]) => id);
}
