// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { spawn } from "node:child_process";
import { access } from "node:fs/promises";
import { setPriority } from "node:os";
import { and, eq, sql } from "drizzle-orm";
import { db } from "../db/client.js";
import { profileChapterFavorites, sceneLabelVectors, videoReadings } from "../db/schema.js";
import { busyReason } from "../ai/busy.js";
import { embedText, IMAGE_MODEL, visualSearchEnabled } from "../ai/clip.js";
import { imageQueueRunning } from "../ai/imageQueue.js";

/**
 * Scene reading: chapters and a guess at the hot stretches for every video,
 * read from what the app already knows about it, before anyone has watched.
 *
 * - Chapters: the visual-search index keeps a vector for each distinct
 *   moment of a video (ai/imageQueue.ts). Where the picture changes sharply
 *   the video is cut; short pieces are folded into their neighbours. Each
 *   chapter is named from a fixed list of places when the image model is
 *   sure, and left unnamed when it isn't. Shown only where ThePornDB has no
 *   chapters for the video.
 * - Heat: what's on screen against what was on screen at this profile's fire
 *   marks, and how loud each stretch is (one low-priority ffmpeg read of the
 *   sound per video). Drawn faintly on the seek bar, and behind Best part,
 *   until real replays take over.
 *
 * Chapters are plain arithmetic on stored vectors. The sound read is the only
 * real work, and like the visual index it runs only while nothing plays, Ask
 * is quiet, and (on a Mac) the machine is plugged in and idle.
 */

/** The places a chapter can be named after, each with what the image model is shown. */
export const SCENE_LABELS: { label: string; prompt: string }[] = [
  { label: "Titles", prompt: "a black screen with white title text" },
  { label: "Interview", prompt: "a fully clothed person sitting and talking to the camera" },
  { label: "Bedroom", prompt: "a photo of a bedroom with a bed" },
  { label: "Sofa", prompt: "a photo of a sofa in a living room" },
  { label: "Shower", prompt: "a photo of people in a shower" },
  { label: "Bath", prompt: "a photo of a bathtub" },
  { label: "Pool", prompt: "a photo of people by a swimming pool" },
  { label: "Beach", prompt: "a photo of a sandy beach by the sea" },
  { label: "Outdoors", prompt: "a photo taken outdoors, with trees and grass" },
  { label: "Kitchen", prompt: "a photo of a kitchen" },
  { label: "Office", prompt: "a photo of an office with a desk" },
  { label: "Car", prompt: "a photo taken inside a car" },
  { label: "Gym", prompt: "a photo of a gym with exercise equipment" },
  { label: "Massage", prompt: "a photo of a massage table" },
  { label: "Stairs", prompt: "a photo of a staircase" },
  { label: "Close-up", prompt: "an extreme close-up of skin" },
];

/** Heat is read in fiftieths of the video, like the replay heatmap. */
export const HEAT_BUCKETS = 50;
/** A frame less like the chapter so far than this starts a new one. */
const CUT = 0.82;
/** Chapters shorter than this (or a thirtieth of the video) are folded in. */
const MIN_CHAPTER_SECONDS = 40;
const MAX_CHAPTERS = 10;
/** CLIP's scale for turning similarities into odds. */
const LOGIT_SCALE = 100;
/** How sure the model has to be before a chapter takes a name. */
const NAME_SURE = 0.6;
/** Fire marks the heat guess learns from, newest first; it needs a few. */
const FIRE_FRAMES = 40;
const MIN_FIRES = 3;
/** The sound is read at this rate: plenty for loudness, little to move. */
const SOUND_RATE = 4000;
const SILENCE_DB = -90;
/** While the sound is read, check this often whether to stop. */
const BUSY_POLL_MS = 10_000;
/** Past this, one read is given up on. */
const MAX_READ_MS = 10 * 60_000;
const FIRST_CHECK_MS = 6 * 60_000;
const CHECK_EVERY_MS = 20 * 60_000;

export type Frame = { at: number; v: number[] };
export type ReadChapter = { start: number; end: number; label: string | null };
type Piece = { start: number; end: number; first: number; last: number; sum: number[] };

const dot = (a: number[], b: number[]) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
};

function unit(v: number[]): number[] {
  const n = Math.sqrt(dot(v, v));
  return n > 0 ? v.map((x) => x / n) : v;
}

function parseVector(text: string): number[] {
  return text.slice(1, -1).split(",").map(Number);
}

/**
 * Cuts a video into chapters from its moments' vectors (in time order).
 * Fewer than two chapters is no chapters: one long shot needs none.
 */
export function cutChapters(frames: Frame[], duration: number): (ReadChapter & { centre: number[] })[] {
  if (frames.length < 2 || !(duration > 0)) return [];
  // Grow a piece while each frame still looks like it.
  const raw: { frames: Frame[]; sum: number[] }[] = [];
  for (const f of frames) {
    const current = raw.at(-1);
    if (current && dot(unit(current.sum), f.v) >= CUT) {
      current.frames.push(f);
      for (let i = 0; i < f.v.length; i++) current.sum[i] += f.v[i];
    } else {
      raw.push({ frames: [f], sum: [...f.v] });
    }
  }
  // A piece runs from halfway between its first frame and the last one
  // before it, to where the next begins.
  let pieces: Piece[] = raw.map((p, i) => ({
    start: i === 0 ? 0 : Math.round((raw[i - 1].frames.at(-1)!.at + p.frames[0].at) / 2),
    end: 0,
    first: p.frames[0].at,
    last: p.frames.at(-1)!.at,
    sum: p.sum,
  }));
  pieces.forEach((p, i) => (p.end = i + 1 < pieces.length ? pieces[i + 1].start : Math.round(duration)));

  const likeness = (a: Piece, b: Piece) => dot(unit(a.sum), unit(b.sum));
  const merge = (i: number) => {
    // Folds piece i+1 into piece i.
    const a = pieces[i];
    const b = pieces[i + 1];
    pieces = [
      ...pieces.slice(0, i),
      { start: a.start, end: b.end, first: a.first, last: b.last, sum: a.sum.map((x, k) => x + b.sum[k]) },
      ...pieces.slice(i + 2),
    ];
  };

  // Fold the shortest too-short piece into whichever neighbour it's more
  // like, until none is left (a cut-away and back is one chapter).
  const shortest = Math.max(MIN_CHAPTER_SECONDS, duration / 30);
  for (;;) {
    if (pieces.length < 2) break;
    let at = -1;
    for (let i = 0; i < pieces.length; i++) {
      const length = pieces[i].end - pieces[i].start;
      if (length < shortest && (at === -1 || length < pieces[at].end - pieces[at].start)) at = i;
    }
    if (at === -1) break;
    const before = at > 0 ? likeness(pieces[at - 1], pieces[at]) : -Infinity;
    const after = at + 1 < pieces.length ? likeness(pieces[at], pieces[at + 1]) : -Infinity;
    merge(before >= after ? at - 1 : at);
  }
  // Neighbours that ended up alike are one chapter; past the cap, the most
  // alike pair goes first.
  for (;;) {
    if (pieces.length < 2) break;
    let best = 0;
    for (let i = 1; i + 1 < pieces.length; i++) if (likeness(pieces[i], pieces[i + 1]) > likeness(pieces[best], pieces[best + 1])) best = i;
    if (likeness(pieces[best], pieces[best + 1]) >= CUT || pieces.length > MAX_CHAPTERS) merge(best);
    else break;
  }
  if (pieces.length < 2) return [];
  return pieces.map((p) => ({ start: p.start, end: p.end, label: null, centre: unit(p.sum) }));
}

/** The place a chapter shows, when the model is sure enough; otherwise null. */
export function nameChapter(centre: number[], labels: { label: string; v: number[] }[]): string | null {
  if (labels.length === 0) return null;
  const logits = labels.map((l) => LOGIT_SCALE * dot(centre, l.v));
  const top = Math.max(...logits);
  const weights = logits.map((x) => Math.exp(x - top));
  const total = weights.reduce((a, b) => a + b, 0);
  const best = weights.indexOf(1);
  return weights[best] / total >= NAME_SURE ? labels[best].label : null;
}

/**
 * Loudness across a video, from its sound as 16-bit mono samples: dBFS per
 * fiftieth, fed in whatever chunks the pipe delivers.
 */
export class LoudnessMeter {
  private readonly sums = new Float64Array(HEAT_BUCKETS);
  private readonly counts = new Float64Array(HEAT_BUCKETS);
  private readonly samplesPerBucket: number;
  private seen = 0;
  private carry: number | null = null;

  constructor(duration: number, rate: number) {
    this.samplesPerBucket = Math.max(1, (duration * rate) / HEAT_BUCKETS);
  }

  push(chunk: Buffer): void {
    let i = 0;
    if (this.carry !== null && chunk.length > 0) {
      this.add(((chunk[0] << 8) | this.carry) << 16 >> 16);
      this.carry = null;
      i = 1;
    }
    for (; i + 1 < chunk.length; i += 2) this.add(chunk.readInt16LE(i));
    if (i < chunk.length) this.carry = chunk[i];
  }

  private add(sample: number): void {
    const bucket = Math.min(HEAT_BUCKETS - 1, Math.floor(this.seen / this.samplesPerBucket));
    this.sums[bucket] += sample * sample;
    this.counts[bucket]++;
    this.seen++;
  }

  /** Null when there was no sound at all. */
  result(): number[] | null {
    if (this.seen === 0) return null;
    const db = Array.from(this.sums, (sum, b) => {
      const n = this.counts[b];
      if (n === 0 || sum === 0) return SILENCE_DB;
      return Math.max(SILENCE_DB, Math.round(10 * Math.log10(sum / n / 32768 ** 2) * 10) / 10);
    });
    return db.some((x) => x > SILENCE_DB) ? db : null;
  }
}

/** A list of numbers spread over 0–1 between two percentiles; null when it barely moves. */
function spread(values: number[], low: number, high: number, least: number): number[] | null {
  const sorted = [...values].sort((a, b) => a - b);
  const lo = sorted[Math.floor(low * (sorted.length - 1))];
  const hi = sorted[Math.ceil(high * (sorted.length - 1))];
  if (!(hi - lo >= least)) return null;
  return values.map((x) => Math.min(1, Math.max(0, (x - lo) / (hi - lo))));
}

/**
 * Where a video probably heats up, 0–100 per fiftieth: what's on screen
 * against what was on screen at the profile's fire marks, and how loud it
 * is. Null when neither says anything.
 */
export function predictHeat(input: {
  frames: Frame[];
  target: number[] | null;
  loudness: number[] | null;
  duration: number;
}): number[] | null {
  const { frames, target, loudness, duration } = input;
  if (!(duration > 0)) return null;
  let picture: number[] | null = null;
  if (target && frames.length >= 2) {
    // A kept moment stands until the next one: the index drops repeats.
    const sims = Array.from({ length: HEAT_BUCKETS }, (_, b) => {
      const t = ((b + 0.5) / HEAT_BUCKETS) * duration;
      let frame = frames[0];
      for (const f of frames) if (f.at <= t) frame = f;
      return dot(frame.v, target);
    });
    picture = spread(sims, 0, 1, 0.03);
  }
  const sound = loudness && loudness.length === HEAT_BUCKETS ? spread(loudness, 0.1, 0.95, 3) : null;
  if (!picture && !sound) return null;
  const blended = Array.from({ length: HEAT_BUCKETS }, (_, b) =>
    picture && sound ? 0.6 * picture[b] + 0.4 * sound[b] : (picture ?? sound)![b],
  );
  // Softened a little, so a stretch beats a blip.
  return blended.map((x, b) =>
    Math.round((100 * ((blended[b - 1] ?? x) + 2 * x + (blended[b + 1] ?? x))) / 4),
  );
}

async function framesOf(mediaItemId: number): Promise<Frame[]> {
  const { rows } = await db.execute<{ at: number; v: string }>(sql`
    select at_seconds as at, embedding::text as v from video_frame_embeddings
    where media_item_id = ${mediaItemId} and model = ${IMAGE_MODEL} order by at_seconds`);
  return rows.map((r) => ({ at: Number(r.at), v: parseVector(r.v) }));
}

let labelCache: { model: string; labels: { label: string; v: number[] }[] } | null = null;

/** The chapter names as vectors: worked out once per model, then read back. */
async function labelVectors(): Promise<{ label: string; v: number[] }[]> {
  if (labelCache?.model === IMAGE_MODEL) return labelCache.labels;
  const stored = await db.select().from(sceneLabelVectors).where(eq(sceneLabelVectors.model, IMAGE_MODEL));
  const byLabel = new Map(stored.map((r) => [r.label, r]));
  const labels: { label: string; v: number[] }[] = [];
  for (const { label, prompt } of SCENE_LABELS) {
    const kept = byLabel.get(label);
    if (kept && kept.prompt === prompt) {
      labels.push({ label, v: kept.embedding });
      continue;
    }
    const v = await embedText(prompt);
    await db
      .insert(sceneLabelVectors)
      .values({ model: IMAGE_MODEL, label, prompt, embedding: v })
      .onConflictDoUpdate({ target: [sceneLabelVectors.model, sceneLabelVectors.label], set: { prompt, embedding: v } });
    labels.push({ label, v });
  }
  labelCache = { model: IMAGE_MODEL, labels };
  return labels;
}

/** Reads one video's sound into a loudness curve, at low priority, stopping if the machine gets busy. */
function readLoudness(file: string, duration: number): Promise<{ loudness: number[] | null } | { busy: string }> {
  return new Promise((resolve) => {
    const meter = new LoudnessMeter(duration, SOUND_RATE);
    const child = spawn(
      "ffmpeg",
      ["-nostdin", "-v", "error", "-i", file, "-map", "0:a:0", "-vn", "-sn", "-dn", "-ac", "1", "-ar", String(SOUND_RATE), "-f", "s16le", "-"],
      { stdio: ["ignore", "pipe", "ignore"] },
    );
    try {
      if (child.pid) setPriority(child.pid, 19);
    } catch {
      // Not allowed here; it still runs, just at normal priority.
    }
    let busy: string | null = null;
    const watch = setInterval(() => {
      void busyReason().then((reason) => {
        if (reason && !busy) {
          busy = reason;
          child.kill("SIGKILL");
        }
      });
    }, BUSY_POLL_MS);
    const limit = setTimeout(() => child.kill("SIGKILL"), MAX_READ_MS);
    child.stdout.on("data", (chunk: Buffer) => meter.push(chunk));
    let settled = false;
    const finish = (value: { loudness: number[] | null } | { busy: string }) => {
      if (settled) return;
      settled = true;
      clearInterval(watch);
      clearTimeout(limit);
      resolve(value);
    };
    child.on("error", () => finish({ loudness: null }));
    child.on("close", (code) => finish(busy ? { busy } : { loudness: code === 0 ? meter.result() : null }));
  });
}

type Candidate = {
  id: number;
  duration: number | null;
  path: string | null;
  framesKey: string | null;
  readKey: string | null;
  loudnessDone: boolean | null;
};

/** Videos with new frames to read chapters from, or sound not yet read. */
async function candidates(): Promise<Candidate[]> {
  const { rows } = await db.execute<{
    id: number;
    duration: number | null;
    path: string | null;
    frames_key: string | null;
    read_key: string | null;
    loudness_done: boolean | null;
  }>(sql`
    select mi.id, mi.duration_seconds as duration,
      (select mf.path from media_files mf where mf.media_item_id = mi.id order by mf.id limit 1) as path,
      fk.key as frames_key, r.frames_key as read_key, r.loudness_done
    from media_items mi
    join media_item_types t on t.id = mi.item_type_id and t.name = 'video'
    left join video_readings r on r.media_item_id = mi.id
    left join (
      select media_item_id, ${IMAGE_MODEL} || ':' || count(*) || ':' || max(id) as key
      from video_frame_embeddings where model = ${IMAGE_MODEL} group by 1
    ) fk on fk.media_item_id = mi.id
    where mi.in_scope and mi.missing_since is null
      and ((fk.key is not null and fk.key is distinct from r.frames_key) or r.loudness_done is not true)
    order by mi.id`);
  return rows.map((r) => ({
    id: Number(r.id),
    duration: r.duration === null ? null : Number(r.duration),
    path: r.path,
    framesKey: r.frames_key,
    readKey: r.read_key,
    loudnessDone: r.loudness_done,
  }));
}

async function save(mediaItemId: number, values: Partial<typeof videoReadings.$inferInsert>): Promise<void> {
  await db
    .insert(videoReadings)
    .values({ mediaItemId, ...values })
    .onConflictDoUpdate({ target: videoReadings.mediaItemId, set: { ...values, readAt: new Date() } });
}

export type ReadingOutcome = { chapters: number; sounds: number; stoppedBecause: string | null };

let running: Promise<ReadingOutcome> | null = null;

/** One pass over whatever needs reading. Exported for tests. */
export function runReadingPass(): Promise<ReadingOutcome> {
  running ??= readAll().finally(() => {
    running = null;
  });
  return running;
}

async function readAll(): Promise<ReadingOutcome> {
  const outcome: ReadingOutcome = { chapters: 0, sounds: 0, stoppedBecause: null };
  // One background job at a time on a small machine.
  if (imageQueueRunning()) return { ...outcome, stoppedBecause: "the visual index is working" };
  const first = await busyReason();
  if (first) return { ...outcome, stoppedBecause: first };
  const todo = await candidates();

  // Chapters first: arithmetic on stored vectors, quick for the whole library.
  const withFrames = todo.filter((c) => c.framesKey && c.framesKey !== c.readKey && c.duration);
  if (withFrames.length > 0 && visualSearchEnabled()) {
    const labels = await labelVectors();
    for (const c of withFrames) {
      const cut = cutChapters(await framesOf(c.id), c.duration!);
      const chapters = cut.map(({ start, end, centre }) => ({ start, end, label: nameChapter(centre, labels) }));
      await save(c.id, { chapters, framesKey: c.framesKey });
      outcome.chapters++;
    }
  }

  // Then the sound, one video at a time, stopping as soon as the machine is wanted.
  for (const c of todo.filter((c) => c.loudnessDone !== true && c.path && c.duration)) {
    const reason = await busyReason();
    if (reason) return { ...outcome, stoppedBecause: reason };
    // A drive that isn't plugged in is tried again next time.
    if (!(await access(c.path!).then(() => true, () => false))) continue;
    const read = await readLoudness(c.path!, c.duration!);
    if ("busy" in read) return { ...outcome, stoppedBecause: read.busy };
    await save(c.id, { loudness: read.loudness, loudnessDone: true });
    outcome.sounds++;
  }
  return outcome;
}

/** Reads in the background: a while after boot, then every twenty minutes. */
export function enableSceneReading(): void {
  const tick = () =>
    void runReadingPass()
      .then((o) => {
        if (o.chapters || o.sounds) console.info(`Scene reading: ${o.chapters} videos chaptered, ${o.sounds} sounds read`);
      })
      .catch((error) => console.error("Scene reading:", error));
  setTimeout(tick, FIRST_CHECK_MS).unref();
  setInterval(tick, CHECK_EVERY_MS).unref();
}

/**
 * A video's read chapters as markers for the seek bar, named after their
 * place or numbered, with this profile's favourites. Empty when unread.
 */
export async function readChapterMarkers(mediaItemId: number, profileId: number) {
  const [row] = await db
    .select({ chapters: videoReadings.chapters })
    .from(videoReadings)
    .where(eq(videoReadings.mediaItemId, mediaItemId));
  const chapters = row?.chapters ?? [];
  if (chapters.length === 0) return [];
  const favourites = await db
    .select({ start: profileChapterFavorites.startSeconds })
    .from(profileChapterFavorites)
    .where(and(eq(profileChapterFavorites.profileId, profileId), eq(profileChapterFavorites.mediaItemId, mediaItemId)));
  const liked = new Set(favourites.map((f) => f.start));
  return chapters.map((c, i) => ({
    // Negative, so they never collide with ThePornDB's stored markers.
    id: -(i + 1),
    mediaItemId,
    title: c.label ?? `Part ${i + 1}`,
    startSeconds: c.start,
    endSeconds: c.end,
    isFavorite: liked.has(c.start),
  }));
}

/** The picture of what this profile fire-marks: the centre of the frames at its newest marks. */
async function fireTarget(profileId: number): Promise<number[] | null> {
  const { rows } = await db.execute<{ v: string }>(sql`
    select v from (
      select distinct on (f.id) f.created_at, fe.embedding::text as v
      from fire_marks f
      join video_frame_embeddings fe on fe.media_item_id = f.media_item_id and fe.model = ${IMAGE_MODEL}
      where f.profile_id = ${profileId}
        and f.created_at > coalesce((select reset_at from profile_taste where profile_id = ${profileId}), 'epoch')
      order by f.id, abs(fe.at_seconds - f.position_seconds)
    ) nearest order by created_at desc limit ${FIRE_FRAMES}`);
  if (rows.length < MIN_FIRES) return null;
  const vectors = rows.map((r) => parseVector(r.v));
  const sum = vectors[0].map((_, i) => vectors.reduce((s, v) => s + v[i], 0));
  return unit(sum);
}

/** The heat guess for one video and profile (see predictHeat). */
export async function predictedHeatFor(mediaItemId: number, profileId: number): Promise<number[] | null> {
  const [[item], [reading]] = await Promise.all([
    db.execute<{ duration: number | null }>(sql`select duration_seconds as duration from media_items where id = ${mediaItemId}`).then((r) => r.rows),
    db.select({ loudness: videoReadings.loudness }).from(videoReadings).where(eq(videoReadings.mediaItemId, mediaItemId)),
  ]);
  const duration = Number(item?.duration ?? 0);
  if (!(duration > 0)) return null;
  const pictures = visualSearchEnabled();
  const [frames, target] = pictures ? await Promise.all([framesOf(mediaItemId), fireTarget(profileId)]) : [[], null];
  return predictHeat({ frames, target, loudness: reading?.loudness ?? null, duration });
}
