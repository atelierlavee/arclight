// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { spawn } from "node:child_process";
import { access } from "node:fs/promises";
import { setPriority } from "node:os";
import { and, eq, sql } from "drizzle-orm";
import { db } from "../db/client.js";
import { profileChapterFavorites, videoReadings } from "../db/schema.js";
import { busyReason } from "../ai/busy.js";
import { IMAGE_MODEL, visualSearchEnabled } from "../ai/clip.js";
import { imageQueueRunning } from "../ai/imageQueue.js";
import { positionReader } from "./positionChapters.js";
import { learnActionCentres, readAction } from "./actionStart.js";

/**
 * Scene reading: chapters and a guess at the hot stretches for every video,
 * read from what the app already knows about it, before anyone has watched.
 *
 * - Chapters: the visual-search index keeps a vector for each distinct
 *   moment of a video (ai/imageQueue.ts). Chapters are named by sex position,
 *   learned from the library's own ThePornDB chapters
 *   (library/positionChapters.ts). Where no position is recognised, the
 *   video is cut where the picture changes sharply, short pieces folded into
 *   their neighbours, and those chapters are left unnamed ("Part N"): never
 *   a room or a guess. Shown only where ThePornDB has no chapters for the
 *   video.
 * - Heat: what's on screen against what was on screen at this profile's fire
 *   marks, and how loud each stretch is (one low-priority ffmpeg read of the
 *   sound per video). Drawn faintly on the seek bar, and behind Best part,
 *   until real replays take over.
 *
 * Chapters are plain arithmetic on stored vectors. The sound read is the only
 * real work, and like the visual index it runs only while nothing plays, Ask
 * is quiet, and (on a Mac) the machine is plugged in and idle.
 */

/** Heat is read in fiftieths of the video, like the replay heatmap. */
export const HEAT_BUCKETS = 50;
/** A frame less like the chapter so far than this starts a new one. */
const CUT = 0.82;
/** Chapters shorter than this (or a thirtieth of the video) are folded in. */
const MIN_CHAPTER_SECONDS = 40;
const MAX_CHAPTERS = 10;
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

/** Shared with library/actionStart.ts, which reads the same stored vectors. */
export const dot = (a: number[], b: number[]) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
};

export function unit(v: number[]): number[] {
  const n = Math.sqrt(dot(v, v));
  return n > 0 ? v.map((x) => x / n) : v;
}

export function parseVector(text: string): number[] {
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

/** Even volume brings every video to about this level, in dBFS. */
export const EVEN_TARGET_DB = -20;
/** Past this either way a video is left louder or quieter than the rest: a near-silent file boosted 30 dB would only be hiss. */
const EVEN_MAX_GAIN_DB = 12;
/** The share of the loudest fiftieths a video's level is taken from. */
const LEVEL_SHARE = 0.7;

/**
 * A video's level in dBFS from its loudness curve: the energy mean of its
 * loudest 70% of fiftieths. Quiet intros, fades and silence would otherwise
 * drag the level down, and the gain up, for the part you actually hear.
 * Null when there's no curve or nothing in it but silence.
 */
export function levelOf(loudness: number[] | null | undefined): number | null {
  if (!loudness || loudness.length === 0) return null;
  const heard = loudness.filter((db) => Number.isFinite(db) && db > SILENCE_DB).sort((a, b) => b - a);
  if (heard.length === 0) return null;
  const loudest = heard.slice(0, Math.max(1, Math.ceil(loudness.length * LEVEL_SHARE)));
  // Averaged as power, not as decibels: a loud stretch and a quiet one sound
  // nearer the loud one, and the plain mean of dB values says otherwise.
  const power = loudest.reduce((sum, db) => sum + 10 ** (db / 10), 0) / loudest.length;
  return Math.round(10 * Math.log10(power) * 10) / 10;
}

/** The gain, in dB, that brings a video to the even-volume target; null when its sound hasn't been read. */
export function evenGainDb(loudness: number[] | null | undefined): number | null {
  const level = levelOf(loudness);
  if (level === null) return null;
  const gain = Math.min(EVEN_MAX_GAIN_DB, Math.max(-EVEN_MAX_GAIN_DB, EVEN_TARGET_DB - level));
  return Math.round(gain * 10) / 10;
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
  positionsKey: string | null;
  loudnessDone: boolean | null;
  /** The action guess's key as stored, and as it would be now (null when there's nothing to read it with). */
  actionKey: string | null;
  actionWanted: string | null;
  chapters: ReadChapter[] | null;
};

/**
 * Videos with new frames to read chapters from, chapters named by an older
 * position check (`positionsKey`), an action guess made from other centres
 * or other ThePornDB chapters (`actionKey`), or sound not yet read.
 */
async function candidates(positionsKey: string | null, actionKey: string | null): Promise<Candidate[]> {
  const { rows } = await db.execute<{
    id: number;
    duration: number | null;
    path: string | null;
    frames_key: string | null;
    read_key: string | null;
    positions_key: string | null;
    loudness_done: boolean | null;
    action_key: string | null;
    action_wanted: string | null;
    chapters: ReadChapter[] | null;
  }>(sql`
    select mi.id, mi.duration_seconds as duration,
      (select mf.path from media_files mf where mf.media_item_id = mi.id order by mf.id limit 1) as path,
      fk.key as frames_key, r.frames_key as read_key, r.positions_key, r.loudness_done,
      r.action_key, r.chapters,
      -- This video's own ThePornDB chapters are part of the key: a re-sync
      -- replaces them with new rows, so their count and newest id change.
      ${actionKey}::text || '|' || coalesce(mk.key, '-') as action_wanted
    from media_items mi
    join media_item_types t on t.id = mi.item_type_id and t.name = 'video'
    left join video_readings r on r.media_item_id = mi.id
    left join (
      select media_item_id, ${IMAGE_MODEL} || ':' || count(*) || ':' || max(id) as key
      from video_frame_embeddings where model = ${IMAGE_MODEL} group by 1
    ) fk on fk.media_item_id = mi.id
    left join (
      select media_item_id, count(*) || ':' || max(id) as key from media_item_markers group by 1
    ) mk on mk.media_item_id = mi.id
    where mi.in_scope and mi.missing_since is null
      and (
        (fk.key is not null and (fk.key is distinct from r.frames_key
          or (${positionsKey}::text is not null and r.positions_key is distinct from ${positionsKey}::text)
          or (${actionKey}::text is not null
            and r.action_key is distinct from ${actionKey}::text || '|' || coalesce(mk.key, '-'))))
        or r.loudness_done is not true
      )
    order by mi.id`);
  return rows.map((r) => ({
    id: Number(r.id),
    duration: r.duration === null ? null : Number(r.duration),
    path: r.path,
    framesKey: r.frames_key,
    readKey: r.read_key,
    positionsKey: r.positions_key,
    loudnessDone: r.loudness_done,
    actionKey: r.action_key,
    actionWanted: r.action_wanted,
    chapters: r.chapters,
  }));
}

/** A video's own ThePornDB chapters, for the action guess. */
async function markersOf(mediaItemId: number): Promise<{ title: string; start: number }[]> {
  const { rows } = await db.execute<{ title: string; start: number }>(sql`
    select title, start_seconds as start from media_item_markers where media_item_id = ${mediaItemId} order by start_seconds`);
  return rows.map((r) => ({ title: r.title, start: Number(r.start) }));
}

async function save(mediaItemId: number, values: Partial<typeof videoReadings.$inferInsert>): Promise<void> {
  await db
    .insert(videoReadings)
    .values({ mediaItemId, ...values })
    .onConflictDoUpdate({ target: videoReadings.mediaItemId, set: { ...values, readAt: new Date() } });
}

export type ReadingOutcome = { chapters: number; actions: number; sounds: number; stoppedBecause: string | null };

let running: Promise<ReadingOutcome> | null = null;

/** Whether a pass is working now (logo detection waits for it). */
export function readingPassRunning(): boolean {
  return running !== null;
}

/** One pass over whatever needs reading. Exported for tests. */
export function runReadingPass(): Promise<ReadingOutcome> {
  running ??= readAll().finally(() => {
    running = null;
  });
  return running;
}

async function readAll(): Promise<ReadingOutcome> {
  const outcome: ReadingOutcome = { chapters: 0, actions: 0, sounds: 0, stoppedBecause: null };
  // One background job at a time on a small machine.
  if (imageQueueRunning()) return { ...outcome, stoppedBecause: "the visual index is working" };
  const first = await busyReason();
  if (first) return { ...outcome, stoppedBecause: first };
  // The position check runs here when it's due; it only reads stored data.
  const positions = visualSearchEnabled() ? await positionReader() : null;
  // So is the action guess, learned the same way from the same examples.
  const action = positions ? await learnActionCentres() : null;
  const todo = await candidates(positions?.key ?? null, action?.key ?? null);

  // Chapters and the action guess first: arithmetic on stored vectors,
  // quick for the whole library.
  const chaptersDue = (c: Candidate) => c.framesKey !== c.readKey || c.positionsKey !== positions?.key;
  const withFrames = todo.filter((c) => c.framesKey && c.duration && (chaptersDue(c) || c.actionKey !== c.actionWanted));
  if (withFrames.length > 0 && positions && action) {
    for (const c of withFrames) {
      const frames = await framesOf(c.id);
      const rechapter = chaptersDue(c);
      const chapters = rechapter ? positions.read(frames, c.duration!, c.id, cutChapters) : (c.chapters ?? []);
      const found = readAction({ markers: await markersOf(c.id), frames, chapters, duration: c.duration!, centres: action.centres });
      await save(c.id, {
        ...(rechapter ? { chapters, framesKey: c.framesKey, positionsKey: positions.key } : {}),
        actionStart: found?.start ?? null,
        actionSource: found?.source ?? null,
        actionKey: c.actionWanted,
      });
      if (rechapter) outcome.chapters++;
      outcome.actions++;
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
 * position or numbered, with this profile's favourites. Empty when unread.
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
