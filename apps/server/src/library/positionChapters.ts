// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { sql } from "drizzle-orm";
import { db } from "../db/client.js";
import { positionChecks } from "../db/schema.js";
import { IMAGE_MODEL } from "../ai/clip.js";

/**
 * Position chapters: naming a video's chapters by sex position, learned from
 * the library's own ThePornDB chapters (docs/position-chapters-plan.md).
 *
 * Videos with ThePornDB chapters ("Missionary 6:00–11:30") and frames in the
 * visual index are the examples: each frame inside a position's chapter is a
 * labelled picture of it. Another video's frame is named by a vote among its
 * most similar example frames: picture against picture, which the image
 * model does far better than picture against words. No model is trained.
 *
 * Before any position is named, a self-check predicts every example video
 * from the others (and again with its whole studio left out, since one
 * studio's videos look alike) and keeps only the positions it gets right
 * often enough. Everything else is left unnamed: no name beats a wrong one.
 *
 * The examples are a few thousand vectors at most, so they are searched in
 * memory. pgvector's HNSW index would filter after finding neighbours across
 * the whole frame table, where labelled frames are about one in a hundred.
 */

/** Bump to have every stored reading redone (a change in how chapters are read). */
const VERSION = "p1";
/** Below this many chaptered, indexed videos, nothing is learned. */
export const MIN_CHAPTERED_VIDEOS = 30;
/** Frames this close to a chapter's start or end are left out: cuts are rarely exact. */
const EDGE_SECONDS = 5;
/** A chapter with no end, and too few ended ones of its kind to judge by, runs at most this long. */
const NO_END_FALLBACK_SECONDS = 300;
/** Ended chapters of a position needed before their median length caps the endless ones. */
const MIN_ENDED_FOR_MEDIAN = 3;
/** A position needs this many example frames, from at least this many videos. */
const MIN_EXAMPLE_FRAMES = 40;
const MIN_EXAMPLE_VIDEOS = 5;
/** Neighbours that vote on each frame. */
const K = 20;
/** How strongly closer neighbours outvote further ones. */
const SHARPNESS = 20;
/** The winning position's share of the vote before a frame takes its name. */
const VOTE_SHARE = 0.6;
/** Precision a position needs in the self-check (by video and by studio) to be named. */
const MIN_PRECISION = 0.7;
/** Confident held-out guesses a position needs before its precision means anything. */
const MIN_SUPPORT = 10;
/** Position runs shorter than this are folded into a neighbour. */
const MIN_RUN_SECONDS = 30;
/** The self-check is redone this often, or sooner when the examples grow by a tenth. */
const RECHECK_MS = 7 * 24 * 60 * 60_000;
const RECHECK_GROWTH = 1.1;
/** With chaptered videos but nothing to check, don't try again sooner than this. */
const RETRY_EMPTY_MS = 6 * 60 * 60_000;

// ---- names ---------------------------------------------------------------

/**
 * The positions that are learned, keyed by their words sorted (so word order
 * and separators don't matter: "Standing Doggystyle" and "Doggystyle -
 * Standing" are one). Acts that happen within a position (Blowjob, Facial,
 * Anal…) and vague names ("Sex") are not positions and are never learned.
 */
const POSITIONS: Record<string, string> = {
  missionary: "Missionary",
  cowgirl: "Cowgirl",
  "cowgirl reverse": "Reverse Cowgirl",
  doggystyle: "Doggystyle",
  "doggystyle standing": "Standing Doggystyle",
  spoon: "Spoon",
  "bone prone": "Prone Bone",
  "fuck side": "Side Fuck",
  ballerina: "Ballerina",
  "69": "69",
  piledriver: "Piledriver",
  lotus: "Lotus",
  standing: "Standing",
};

/** Words that mean the same position word. */
const WORD_ALIASES: Record<string, string> = {
  doggy: "doggystyle",
  doggie: "doggystyle",
  spooning: "spoon",
  riding: "cowgirl",
  sixtynine: "69",
  pronebone: "prone",
};

/** Words that say nothing about the position ("Missionary POV", "Anal Doggystyle"). */
const IGNORED_WORDS = new Set(["pov", "position", "anal", "the", "a", "style"]);

/**
 * The position a chapter title names, in its display spelling, or null when
 * it names an act, something vague, or nothing known.
 */
export function positionOf(title: string): string | null {
  const words = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean)
    .map((w) => WORD_ALIASES[w] ?? w)
    // "Prone Bone" written as one word comes back as "prone"; give it its bone.
    .flatMap((w) => (w === "prone" ? ["prone", "bone"] : [w]))
    .filter((w) => !IGNORED_WORDS.has(w));
  const key = [...new Set(words)].sort().join(" ");
  return POSITIONS[key] ?? null;
}

// ---- examples ------------------------------------------------------------

export type Marker = { title: string; start: number; end: number | null };
export type Frame = { at: number; v: number[] };
export type ExampleVideo = { id: number; studioId: number | null; duration: number; markers: Marker[]; frames: Frame[] };

/** How long each position's chapters usually run, from the ones that have an end. */
export function medianLengths(videos: Pick<ExampleVideo, "markers">[]): Map<string, number> {
  const lengths = new Map<string, number[]>();
  for (const video of videos) {
    for (const m of video.markers) {
      const position = positionOf(m.title);
      if (!position || m.end === null || m.end <= m.start) continue;
      lengths.set(position, [...(lengths.get(position) ?? []), m.end - m.start]);
    }
  }
  const medians = new Map<string, number>();
  for (const [position, list] of lengths) {
    if (list.length < MIN_ENDED_FOR_MEDIAN) continue;
    const sorted = [...list].sort((a, b) => a - b);
    medians.set(position, sorted[Math.floor(sorted.length / 2)]);
  }
  return medians;
}

/**
 * Each frame of one video labelled with the position whose chapter it falls
 * in. Frames near a chapter's edges, inside an act's chapter, or inside two
 * positions at once are left out.
 */
export function labelFrames(video: ExampleVideo, medians: Map<string, number>): { at: number; v: number[]; position: string }[] {
  const markers = [...video.markers].sort((a, b) => a.start - b.start);
  const spans = markers.map((m, i) => {
    const position = positionOf(m.title);
    let end = m.end;
    if (end === null || end <= m.start) {
      // Runs to the next chapter, but never past its kind's usual length:
      // the last chapter would otherwise swallow the outro and credits.
      const next = markers.slice(i + 1).find((n) => n.start > m.start)?.start ?? video.duration;
      const cap = (position && medians.get(position)) || NO_END_FALLBACK_SECONDS;
      end = Math.min(next, m.start + cap);
    }
    return { position, start: m.start, end: Math.min(end, video.duration) };
  });
  const labelled: { at: number; v: number[]; position: string }[] = [];
  for (const frame of video.frames) {
    const inside = spans.filter((s) => frame.at >= s.start && frame.at <= s.end);
    if (inside.length === 0 || inside.some((s) => s.position === null)) continue;
    const positions = new Set(inside.map((s) => s.position!));
    if (positions.size !== 1) continue;
    const away = inside.every((s) => frame.at >= s.start + EDGE_SECONDS && frame.at <= s.end - EDGE_SECONDS);
    if (away) labelled.push({ at: frame.at, v: frame.v, position: inside[0].position! });
  }
  return labelled;
}

/**
 * Every labelled frame, as one flat array for quick search. Positions with
 * too few frames or videos are dropped.
 */
export type ExampleSet = {
  count: number;
  dims: number;
  vectors: Float32Array;
  video: Int32Array;
  /** The studio, or the video itself when it has none: what the studio-out check leaves out together. */
  group: Int32Array;
  label: Int32Array;
  positions: string[];
  /** Per position: example frames and the videos they came from. */
  support: { frames: number; videos: number }[];
  videoCount: number;
};

export function buildExampleSet(videos: ExampleVideo[]): ExampleSet {
  const medians = medianLengths(videos);
  const perVideo = videos.map((v) => ({ video: v, frames: labelFrames(v, medians) }));
  const tally = new Map<string, { frames: number; videos: Set<number> }>();
  for (const { video, frames } of perVideo) {
    for (const f of frames) {
      const t = tally.get(f.position) ?? { frames: 0, videos: new Set<number>() };
      t.frames++;
      t.videos.add(video.id);
      tally.set(f.position, t);
    }
  }
  const positions = [...tally.entries()]
    .filter(([, t]) => t.frames >= MIN_EXAMPLE_FRAMES && t.videos.size >= MIN_EXAMPLE_VIDEOS)
    .map(([p]) => p)
    .sort();
  const index = new Map(positions.map((p, i) => [p, i]));
  const kept = perVideo.flatMap(({ video, frames }) =>
    frames.filter((f) => index.has(f.position)).map((f) => ({ video, f })),
  );
  const dims = kept[0]?.f.v.length ?? 0;
  const set: ExampleSet = {
    count: kept.length,
    dims,
    vectors: new Float32Array(kept.length * dims),
    video: new Int32Array(kept.length),
    group: new Int32Array(kept.length),
    label: new Int32Array(kept.length),
    positions,
    support: positions.map((p) => ({ frames: tally.get(p)!.frames, videos: tally.get(p)!.videos.size })),
    videoCount: new Set(kept.map((k) => k.video.id)).size,
  };
  kept.forEach(({ video, f }, i) => {
    set.vectors.set(f.v, i * dims);
    set.video[i] = video.id;
    // Studios and videos share one number line: videos without a studio go negative.
    set.group[i] = video.studioId ?? -video.id;
    set.label[i] = index.get(f.position)!;
  });
  return set;
}

// ---- the vote ------------------------------------------------------------

/** Similarity of a frame to every example. */
function similarities(set: ExampleSet, v: ArrayLike<number>): Float32Array {
  const sims = new Float32Array(set.count);
  const { dims, vectors } = set;
  for (let i = 0; i < set.count; i++) {
    let s = 0;
    const base = i * dims;
    for (let d = 0; d < dims; d++) s += vectors[base + d] * v[d];
    sims[i] = s;
  }
  return sims;
}

/** The k most similar examples that `skip` doesn't rule out, most similar first. */
function topK(sims: Float32Array, k: number, skip: (i: number) => boolean): number[] {
  const best: number[] = [];
  for (let i = 0; i < sims.length; i++) {
    if (skip(i)) continue;
    if (best.length < k) best.push(i);
    else if (sims[i] > sims[best[k - 1]]) best[k - 1] = i;
    else continue;
    // Bubble the newcomer up to its place.
    for (let j = best.length - 1; j > 0 && sims[best[j - 1]] < sims[best[j]]; j--) {
      [best[j - 1], best[j]] = [best[j], best[j - 1]];
    }
  }
  return best;
}

/** The position the neighbours agree on, or null when the vote is split. */
function vote(set: ExampleSet, sims: Float32Array, neighbours: number[]): number | null {
  if (neighbours.length === 0) return null;
  const top = sims[neighbours[0]];
  const weights = new Map<number, number>();
  let total = 0;
  for (const i of neighbours) {
    const w = Math.exp(SHARPNESS * (sims[i] - top));
    weights.set(set.label[i], (weights.get(set.label[i]) ?? 0) + w);
    total += w;
  }
  let winner = -1;
  let most = 0;
  for (const [label, w] of weights) if (w > most) [winner, most] = [label, w];
  return most / total >= VOTE_SHARE ? winner : null;
}

/** One position (or null) per frame, before smoothing. Exported for tests. */
export function guessFrames(set: ExampleSet, frames: Frame[], recognised: Set<string>, videoId: number | null = null): (string | null)[] {
  if (set.count === 0) return frames.map(() => null);
  return frames.map((f) => {
    const sims = similarities(set, f.v);
    const winner = vote(set, sims, topK(sims, K, (i) => set.video[i] === videoId));
    const name = winner === null ? null : set.positions[winner];
    return name && recognised.has(name) ? name : null;
  });
}

/** A lone frame that disagrees with both neighbours takes their answer (a cut-away isn't a chapter). */
export function smooth(labels: (string | null)[]): (string | null)[] {
  return labels.map((l, i) =>
    i > 0 && i + 1 < labels.length && labels[i - 1] === labels[i + 1] && l !== labels[i - 1] ? labels[i - 1] : l,
  );
}

export type ReadChapter = { start: number; end: number; label: string | null };
type Run = { start: number; end: number; label: string | null; frames: Frame[] };

/**
 * Frames and their positions as chapters: runs of one position become a
 * chapter, short runs fold into the longer neighbour, and stretches where
 * nothing is recognised are cut where the picture changes (`cutUnsure`) and
 * left unnamed. Fewer than two chapters is no chapters.
 */
export function chaptersFrom(
  frames: Frame[],
  labels: (string | null)[],
  duration: number,
  cutUnsure: (frames: Frame[], length: number) => { start: number; end: number }[],
): ReadChapter[] {
  if (frames.length === 0 || !(duration > 0)) return [];
  let runs: Run[] = [];
  frames.forEach((f, i) => {
    const last = runs.at(-1);
    if (last && last.label === labels[i]) last.frames.push(f);
    else runs.push({ start: 0, end: 0, label: labels[i], frames: [f] });
  });
  runs.forEach((r, i) => {
    r.start = i === 0 ? 0 : Math.round((runs[i - 1].frames.at(-1)!.at + r.frames[0].at) / 2);
  });
  runs.forEach((r, i) => (r.end = i + 1 < runs.length ? runs[i + 1].start : Math.round(duration)));

  const joinSame = () => {
    const joined: Run[] = [];
    for (const r of runs) {
      const last = joined.at(-1);
      if (last && last.label === r.label) {
        last.end = r.end;
        last.frames.push(...r.frames);
      } else joined.push({ ...r, frames: [...r.frames] });
    }
    runs = joined;
  };
  for (;;) {
    joinSame();
    if (runs.length < 2) break;
    let at = -1;
    runs.forEach((r, i) => {
      const length = r.end - r.start;
      if (length < MIN_RUN_SECONDS && (at === -1 || length < runs[at].end - runs[at].start)) at = i;
    });
    if (at === -1) break;
    const before = runs[at - 1];
    const after = runs[at + 1];
    const into = !after || (before && before.end - before.start >= after.end - after.start) ? before : after;
    runs[at].label = into.label;
  }

  const chapters: ReadChapter[] = [];
  for (const r of runs) {
    if (r.label !== null) {
      chapters.push({ start: r.start, end: r.end, label: r.label });
      continue;
    }
    const relative = r.frames.map((f) => ({ at: f.at - r.start, v: f.v }));
    const pieces = cutUnsure(relative, r.end - r.start);
    if (pieces.length === 0) chapters.push({ start: r.start, end: r.end, label: null });
    else for (const p of pieces) chapters.push({ start: r.start + p.start, end: r.start + p.end, label: null });
  }
  return chapters.length < 2 ? [] : chapters;
}

/** A video's chapters, named by the positions it recognises. */
export function readPositions(
  set: ExampleSet,
  recognised: Set<string>,
  frames: Frame[],
  duration: number,
  videoId: number,
  cutUnsure: (frames: Frame[], length: number) => { start: number; end: number }[],
): ReadChapter[] {
  const labels = smooth(guessFrames(set, frames, recognised, videoId));
  return chaptersFrom(frames, labels, duration, cutUnsure);
}

// ---- the self-check ------------------------------------------------------

export type PositionCheck = {
  position: string;
  examples: number;
  videos: number;
  /** Confident held-out guesses of this position (video left out). */
  support: number;
  precisionVideo: number;
  precisionStudio: number;
  recognised: boolean;
};

/**
 * Predicts every example frame from the others, once with its video left out
 * and once with its whole studio left out, and scores each position by how
 * often a guess of it was right. Yields to the event loop as it goes.
 */
export async function selfCheck(set: ExampleSet): Promise<PositionCheck[]> {
  const n = set.positions.length;
  const guessed = { video: new Array(n).fill(0), studio: new Array(n).fill(0) };
  const right = { video: new Array(n).fill(0), studio: new Array(n).fill(0) };
  const v = new Float32Array(set.dims);
  for (let i = 0; i < set.count; i++) {
    if (i % 50 === 49) await new Promise((resolve) => setImmediate(resolve));
    v.set(set.vectors.subarray(i * set.dims, (i + 1) * set.dims));
    const sims = similarities(set, v);
    const truth = set.label[i];
    const byVideo = vote(set, sims, topK(sims, K, (j) => set.video[j] === set.video[i]));
    const byStudio = vote(set, sims, topK(sims, K, (j) => set.group[j] === set.group[i]));
    if (byVideo !== null) {
      guessed.video[byVideo]++;
      if (byVideo === truth) right.video[byVideo]++;
    }
    if (byStudio !== null) {
      guessed.studio[byStudio]++;
      if (byStudio === truth) right.studio[byStudio]++;
    }
  }
  return set.positions.map((position, p) => {
    const precisionVideo = guessed.video[p] ? right.video[p] / guessed.video[p] : 0;
    const precisionStudio = guessed.studio[p] ? right.studio[p] / guessed.studio[p] : 0;
    return {
      position,
      examples: set.support[p].frames,
      videos: set.support[p].videos,
      support: guessed.video[p],
      precisionVideo,
      precisionStudio,
      recognised: guessed.video[p] >= MIN_SUPPORT && Math.min(precisionVideo, precisionStudio) >= MIN_PRECISION,
    };
  });
}

// ---- the library ---------------------------------------------------------

function parseVector(text: string): number[] {
  return text.slice(1, -1).split(",").map(Number);
}

/** Videos with ThePornDB chapters and indexed frames: the examples. Also what library/actionStart.ts learns from. */
export async function loadExampleVideos(): Promise<ExampleVideo[]> {
  const { rows: items } = await db.execute<{ id: number; studio_id: number | null; duration: number }>(sql`
    select mi.id, mi.studio_id, mi.duration_seconds as duration from media_items mi
    where mi.duration_seconds > 0
      and exists (select 1 from media_item_markers m where m.media_item_id = mi.id)
      and exists (select 1 from video_frame_embeddings f where f.media_item_id = mi.id and f.model = ${IMAGE_MODEL})`);
  if (items.length === 0) return [];
  const ids = items.map((i) => Number(i.id));
  const idList = sql.join(ids.map((id) => sql`${id}`), sql`, `);
  const [{ rows: markers }, { rows: frames }] = await Promise.all([
    db.execute<{ media_item_id: number; title: string; start_seconds: number; end_seconds: number | null }>(sql`
      select media_item_id, title, start_seconds, end_seconds from media_item_markers
      where media_item_id in (${idList}) order by media_item_id, start_seconds`),
    db.execute<{ media_item_id: number; at: number; v: string }>(sql`
      select media_item_id, at_seconds as at, embedding::text as v from video_frame_embeddings
      where model = ${IMAGE_MODEL} and media_item_id in (${idList}) order by media_item_id, at_seconds`),
  ]);
  const byId = new Map<number, ExampleVideo>(
    items.map((i) => [
      Number(i.id),
      { id: Number(i.id), studioId: i.studio_id === null ? null : Number(i.studio_id), duration: Number(i.duration), markers: [], frames: [] },
    ]),
  );
  for (const m of markers) {
    byId.get(Number(m.media_item_id))?.markers.push({
      title: m.title,
      start: Number(m.start_seconds),
      end: m.end_seconds === null ? null : Number(m.end_seconds),
    });
  }
  for (const f of frames) byId.get(Number(f.media_item_id))?.frames.push({ at: Number(f.at), v: parseVector(f.v) });
  return [...byId.values()];
}

/** Changes whenever an example video's chapters or frames do. */
export async function examplesSignature(): Promise<string> {
  const { rows } = await db.execute<{ markers: string; frames: string }>(sql`
    select
      (select count(*) || ':' || coalesce(max(id), 0) from media_item_markers) as markers,
      (select count(*) || ':' || coalesce(max(f.id), 0) from video_frame_embeddings f
        where f.model = ${IMAGE_MODEL}
          and exists (select 1 from media_item_markers m where m.media_item_id = f.media_item_id)) as frames`);
  return `${IMAGE_MODEL}|${rows[0].markers}|${rows[0].frames}`;
}

let cachedSet: { signature: string; set: ExampleSet } | null = null;

async function exampleSet(): Promise<ExampleSet> {
  const signature = await examplesSignature();
  if (cachedSet?.signature !== signature) cachedSet = { signature, set: buildExampleSet(await loadExampleVideos()) };
  return cachedSet.set;
}

export type PositionReader = {
  /** Stored beside each reading; a reading with another key is redone. */
  key: string;
  read: (
    frames: Frame[],
    duration: number,
    videoId: number,
    cutUnsure: (frames: Frame[], length: number) => { start: number; end: number }[],
  ) => ReadChapter[];
};

let lastEmptyCheck = 0;

/** The stored check, oldest row's time and example count; null when never checked. */
async function storedCheck(): Promise<{ rows: (typeof positionChecks.$inferSelect)[]; checkedAt: Date | null; exampleVideos: number }> {
  const rows = await db.select().from(positionChecks);
  if (rows.length === 0) return { rows, checkedAt: null, exampleVideos: 0 };
  return {
    rows,
    checkedAt: new Date(Math.min(...rows.map((r) => r.checkedAt.getTime()))),
    exampleVideos: rows[0].exampleVideos,
  };
}

/**
 * Runs the self-check when it's due (never run, a week old, or the examples
 * grew by a tenth), and returns what reading a video needs. Always gives a
 * reader: with too few examples it recognises nothing, and every chapter is
 * left unnamed.
 */
export async function positionReader(): Promise<PositionReader> {
  const set = await exampleSet();
  let stored = await storedCheck();
  const enough = set.videoCount >= MIN_CHAPTERED_VIDEOS && set.positions.length > 0;
  const due =
    enough &&
    (stored.checkedAt === null
      ? Date.now() - lastEmptyCheck > RETRY_EMPTY_MS
      : Date.now() - stored.checkedAt.getTime() > RECHECK_MS || set.videoCount >= stored.exampleVideos * RECHECK_GROWTH);
  if (due) {
    const started = Date.now();
    const results = await selfCheck(set);
    const checkedAt = new Date();
    await db.transaction(async (tx) => {
      await tx.delete(positionChecks);
      if (results.length) {
        await tx.insert(positionChecks).values(results.map((r) => ({ ...r, exampleVideos: set.videoCount, checkedAt })));
      }
    });
    if (results.length === 0) lastEmptyCheck = Date.now();
    const named = results.filter((r) => r.recognised).map((r) => r.position);
    console.info(
      `Position chapters: checked ${results.length} positions from ${set.videoCount} videos in ${Date.now() - started} ms; ` +
        `recognises ${named.length ? named.join(", ") : "none yet"}`,
    );
    stored = await storedCheck();
  }
  const recognised = new Set(enough ? stored.rows.filter((r) => r.recognised).map((r) => r.position) : []);
  const key =
    recognised.size === 0
      ? `${VERSION}:none`
      : `${VERSION}:${stored.checkedAt!.getTime()}:${[...recognised].sort().join(",")}`;
  return {
    key,
    read: (frames, duration, videoId, cutUnsure) => readPositions(set, recognised, frames, duration, videoId, cutUnsure),
  };
}

export type PositionStatus = {
  /** Chaptered videos with frames indexed, and how many are needed. */
  chapteredVideos: number;
  needed: number;
  checkedAt: string | null;
  positions: { name: string; precision: number; examples: number; videos: number; recognised: boolean }[];
};

/** What Settings shows: how many examples there are and what is recognised. */
export async function positionStatus(): Promise<PositionStatus> {
  const [{ rows }, stored] = await Promise.all([
    db.execute<{ n: number }>(sql`
      select count(distinct f.media_item_id) as n from video_frame_embeddings f
      where f.model = ${IMAGE_MODEL}
        and exists (select 1 from media_item_markers m where m.media_item_id = f.media_item_id)`),
    storedCheck(),
  ]);
  return {
    chapteredVideos: Number(rows[0].n),
    needed: MIN_CHAPTERED_VIDEOS,
    checkedAt: stored.checkedAt?.toISOString() ?? null,
    positions: stored.rows
      .map((r) => ({
        name: r.position,
        precision: Math.min(r.precisionVideo, r.precisionStudio),
        examples: r.examples,
        videos: r.videos,
        recognised: r.recognised,
      }))
      .sort((a, b) => Number(b.recognised) - Number(a.recognised) || b.precision - a.precision),
  };
}

/** For tests: forget the cached examples and the empty-check pause. */
export function resetPositionsForTest(): void {
  cachedSet = null;
  lastEmptyCheck = 0;
}
