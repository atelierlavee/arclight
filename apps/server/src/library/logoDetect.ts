// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { spawn } from "node:child_process";
import { access } from "node:fs/promises";
import { setPriority } from "node:os";
import { eq, sql } from "drizzle-orm";
import { db } from "../db/client.js";
import { mediaItems, studios, videoLogos, type LogoBox } from "../db/schema.js";
import { busyReason } from "../ai/busy.js";
import { imageQueueRunning } from "../ai/imageQueue.js";
import { readingPassRunning } from "./sceneReading.js";

/**
 * Hide logo: where a studio's watermark sits, so the player can crop that
 * strip off while a video plays. The file is never touched; the player only
 * draws less of it (apps/web/src/lib/logoCrop.ts).
 *
 * - Per video: about twenty frames spread across it, grabbed small and grey
 *   by ffmpeg. A watermark is the patch near an edge that barely changes
 *   from frame to frame while the picture around it does, and that has
 *   sharp edges of its own (lettering). Dark and nearly still videos can't
 *   tell the two apart, so they are left undecided.
 * - Per studio: a box at about the same place in three or more of its
 *   videos confirms it for the whole studio, which covers the videos the
 *   first step couldn't decide.
 * - The crop: the box plus a small margin, from whichever edge costs the
 *   least picture, and never more than 15% of it.
 *
 * The frame grabs are the only real work. Like scene reading they run at low
 * priority and only while nothing plays, Ask is quiet, and (on a Mac) the
 * machine is plugged in and idle. Checked videos are recorded with their
 * file's size and date, so a pass picks up where the last one stopped.
 */

/** Bump when the check changes, so every video is looked at again. */
const CHECK_VERSION = 1;
/** Frames are grabbed at this size: big enough for a small watermark's lettering. */
export const FRAME_WIDTH = 640;
export const FRAME_HEIGHT = 360;
const FRAMES = 20;
/** Fewer frames than this and the check can't tell a still patch from a still scene. */
const MIN_FRAMES = 8;
/** Shorter videos are left alone: too few different moments to compare. */
const MIN_DURATION_SECONDS = 30;
/** Only this outer share of the picture is searched; a watermark sits near an edge. */
const BAND = 0.2;
/** A box further than this from every edge of the picture isn't a watermark. */
const MAX_EDGE_GAP = 0.12;
/** A pixel counts as still when it changes less than this share of how much the picture does. */
const STILL_SHARE = 0.3;
const MIN_STILL = 3;
/** Edge strength (0–255, a full black-to-white step is 255) a watermark's lettering reaches. */
const EDGE = 40;
/** The picture must change at least this much (typical per-pixel deviation, 0–255), or it's too still to judge. */
const MIN_MOTION = 6;
/** Below this average brightness (0–255) a video is too dark to judge. */
const MIN_BRIGHTNESS = 28;
/** Rows and columns this dark and still are letterbox bars. */
const BAR_DARK = 24;
const BAR_STILL = 3;
/** Pixels are grouped in cells this size, and cells this many apart join one shape. */
const CELL = 8;
const CELL_REACH = 2;
const CELL_MIN = 3;
/** Fewer still, sharp pixels than this is noise, not a watermark. */
const MIN_PIXELS = 40;
/** Bigger than this is a still background or a letterbox line, not a watermark. */
const MAX_BOX_W = 0.35;
const MAX_BOX_H = 0.25;
/** More still, sharp pixels than this share of the searched band: a still scene, not a watermark. */
const MAX_CLUTTER = 0.03;
/** Studio: this many videos with a box at about the same place confirm it. */
export const STUDIO_AGREEMENT = 3;
/** Two boxes are at about the same place when their centres are this close, each way. */
const SAME_PLACE = 0.05;
/** The crop is the box plus this margin, and never more than this. */
const MARGIN = 0.01;
export const MAX_CROP = 0.15;
const FRAME_TIMEOUT_MS = 60_000;
const BUSY_EVERY_FRAMES = 5;
const FIRST_CHECK_MS = 8 * 60_000;
const CHECK_EVERY_MS = 20 * 60_000;

/** One grey frame: a byte per pixel, row by row. */
export type GreyFrame = { width: number; height: number; data: Uint8Array };
export type LogoFinding = {
  box: LogoBox | null;
  /** found, none (nothing like a watermark), or why it couldn't tell. */
  why: "found" | "none" | "dark" | "still" | "busy" | "too few frames";
};
export type CropEdge = "top" | "bottom" | "left" | "right";
export type LogoCrop = { edge: CropEdge; fraction: number };

const round = (n: number, places = 4) => Math.round(n * 10 ** places) / 10 ** places;

/** Rows (or columns) that are letterbox bars: dark and unchanging all the way across. */
function barLines(count: number, span: number, at: (line: number, k: number) => number, mean: Float32Array, dev: Float32Array): boolean[] {
  return Array.from({ length: count }, (_, line) => {
    let light = 0;
    let moving = 0;
    for (let k = 0; k < span; k++) {
      const i = at(line, k);
      light += mean[i];
      moving += dev[i];
    }
    return light / span < BAR_DARK && moving / span < BAR_STILL;
  });
}

/** The first and last line that isn't a bar: where the picture itself is. */
function pictureSpan(bars: boolean[]): [number, number] {
  const first = bars.indexOf(false);
  if (first === -1) return [0, bars.length - 1];
  return [first, bars.lastIndexOf(false)];
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/**
 * Finds a watermark in frames spread across one video: the patch near an
 * edge that stays put while the rest of the picture changes, and has sharp
 * edges. Its box is in fractions of the frame.
 */
export function findLogoBox(frames: GreyFrame[]): LogoFinding {
  if (frames.length < MIN_FRAMES) return { box: null, why: "too few frames" };
  const { width: W, height: H } = frames[0];
  const usable = frames.filter((f) => f.width === W && f.height === H && f.data.length >= W * H);
  if (usable.length < MIN_FRAMES) return { box: null, why: "too few frames" };
  const n = usable.length;
  const size = W * H;

  // How bright each pixel is on average, and how much it changes.
  const mean = new Float32Array(size);
  const dev = new Float32Array(size);
  for (const f of usable) for (let i = 0; i < size; i++) mean[i] += f.data[i];
  for (let i = 0; i < size; i++) mean[i] /= n;
  for (const f of usable) {
    for (let i = 0; i < size; i++) {
      const d = f.data[i] - mean[i];
      dev[i] += d * d;
    }
  }
  for (let i = 0; i < size; i++) dev[i] = Math.sqrt(dev[i] / n);

  // Letterbox bars are dark and still too, and their border with the picture
  // is a sharp edge in the average: left out, or every letterboxed video
  // would have a "watermark" the width of the frame.
  const barRows = barLines(H, W, (y, x) => y * W + x, mean, dev);
  const barCols = barLines(W, H, (x, y) => y * W + x, mean, dev);
  const [top, bottom] = pictureSpan(barRows);
  const [left, right] = pictureSpan(barCols);
  const nearBarBorder = (lines: boolean[], at: number) => {
    for (let k = Math.max(1, at - 2); k <= Math.min(lines.length - 1, at + 2); k++) if (lines[k] !== lines[k - 1]) return true;
    return false;
  };

  // How much the picture itself changes, and how bright it is, from a
  // sample of its pixels (bars left out).
  const motions: number[] = [];
  let light = 0;
  let sampled = 0;
  for (let y = top; y <= bottom; y += 2) {
    for (let x = left; x <= right; x += 2) {
      const i = y * W + x;
      motions.push(dev[i]);
      light += mean[i];
      sampled++;
    }
  }
  const motion = median(motions);
  if (sampled === 0 || light / sampled < MIN_BRIGHTNESS) return { box: null, why: "dark" };
  if (motion < MIN_MOTION) return { box: null, why: "still" };
  const stillLimit = Math.max(MIN_STILL, motion * STILL_SHARE);

  // The searched band: the outer fifth of the picture, and the bars themselves.
  const pw = right - left + 1;
  const ph = bottom - top + 1;
  const inBand = (x: number, y: number) =>
    x < left + BAND * pw || x > right - BAND * pw || y < top + BAND * ph || y > bottom - BAND * ph;

  const gw = Math.ceil(W / CELL);
  const gh = Math.ceil(H / CELL);
  const counts = new Int32Array(gw * gh);
  const cellBox = Array.from({ length: gw * gh }, () => [Infinity, Infinity, -Infinity, -Infinity]);
  let bandPixels = 0;
  let found = 0;
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      if (!inBand(x, y)) continue;
      bandPixels++;
      const i = y * W + x;
      if (dev[i] > stillLimit) continue;
      if (nearBarBorder(barRows, y) || nearBarBorder(barCols, x)) continue;
      // Sobel on the average picture: lettering that stays put stays sharp
      // there, while anything that moves blurs away.
      const gx =
        mean[i - W + 1] + 2 * mean[i + 1] + mean[i + W + 1] - mean[i - W - 1] - 2 * mean[i - 1] - mean[i + W - 1];
      const gy =
        mean[i + W - 1] + 2 * mean[i + W] + mean[i + W + 1] - mean[i - W - 1] - 2 * mean[i - W] - mean[i - W + 1];
      if (Math.sqrt(gx * gx + gy * gy) / 4 < EDGE) continue;
      const c = Math.floor(y / CELL) * gw + Math.floor(x / CELL);
      counts[c]++;
      const b = cellBox[c];
      b[0] = Math.min(b[0], x);
      b[1] = Math.min(b[1], y);
      b[2] = Math.max(b[2], x);
      b[3] = Math.max(b[3], y);
      found++;
    }
  }
  // A still room or a fixed camera has still, sharp detail everywhere.
  if (bandPixels > 0 && found / bandPixels > MAX_CLUTTER) return { box: null, why: "busy" };

  // Group the cells into shapes; letters a few pixels apart are one shape.
  const seen = new Uint8Array(gw * gh);
  let best: { pixels: number; box: number[] } | null = null;
  for (let start = 0; start < gw * gh; start++) {
    if (seen[start] || counts[start] < CELL_MIN) continue;
    seen[start] = 1;
    const queue = [start];
    let pixels = 0;
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    while (queue.length > 0) {
      const c = queue.pop()!;
      pixels += counts[c];
      const b = cellBox[c];
      box[0] = Math.min(box[0], b[0]);
      box[1] = Math.min(box[1], b[1]);
      box[2] = Math.max(box[2], b[2]);
      box[3] = Math.max(box[3], b[3]);
      const cx = c % gw;
      const cy = Math.floor(c / gw);
      for (let dy = -CELL_REACH; dy <= CELL_REACH; dy++) {
        for (let dx = -CELL_REACH; dx <= CELL_REACH; dx++) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue;
          const next = ny * gw + nx;
          if (seen[next] || counts[next] < CELL_MIN) continue;
          seen[next] = 1;
          queue.push(next);
        }
      }
    }
    if (!best || pixels > best.pixels) best = { pixels, box };
  }
  if (!best || best.pixels < MIN_PIXELS) return { box: null, why: "none" };

  const [x0, y0, x1, y1] = best.box;
  const box: LogoBox = { x: round(x0 / W), y: round(y0 / H), w: round((x1 - x0 + 1) / W), h: round((y1 - y0 + 1) / H) };
  if (box.w > MAX_BOX_W || box.h > MAX_BOX_H) return { box: null, why: "none" };
  // Near an edge of the picture (a box in a bar is nearer still).
  const gap = Math.min(
    (x0 - left) / pw,
    (right - x1) / pw,
    (y0 - top) / ph,
    (bottom - y1) / ph,
  );
  if (gap > MAX_EDGE_GAP) return { box: null, why: "none" };
  return { box, why: "found" };
}

/** Whether two boxes are about the same place: one studio's watermark in two of its videos. */
export function boxesAgree(a: LogoBox, b: LogoBox): boolean {
  const close = (p: number, q: number) => Math.abs(p - q) <= SAME_PLACE;
  return close(a.x + a.w / 2, b.x + b.w / 2) && close(a.y + a.h / 2, b.y + b.h / 2);
}

/**
 * A studio's watermark from its videos' boxes: the place most of them agree
 * on, once at least three do. Its edges are the middle of theirs, so one
 * loose box doesn't stretch it.
 */
export function studioLogoBox(boxes: LogoBox[]): LogoBox | null {
  let cluster: LogoBox[] = [];
  for (const box of boxes) {
    const agreeing = boxes.filter((other) => boxesAgree(box, other));
    if (agreeing.length > cluster.length) cluster = agreeing;
  }
  if (cluster.length < STUDIO_AGREEMENT) return null;
  const x = median(cluster.map((b) => b.x));
  const y = median(cluster.map((b) => b.y));
  const right = median(cluster.map((b) => b.x + b.w));
  const bottom = median(cluster.map((b) => b.y + b.h));
  return { x: round(x), y: round(y), w: round(right - x), h: round(bottom - y) };
}

/**
 * How to crop a watermark off: from whichever edge costs the least picture,
 * the box plus a small margin. Null when that would be more than 15%.
 */
export function cropFor(box: LogoBox): LogoCrop | null {
  // In this order on a tie: a strip off the top or bottom only thickens the
  // bars a widescreen picture already has.
  const options: LogoCrop[] = [
    { edge: "bottom", fraction: 1 - box.y + MARGIN },
    { edge: "top", fraction: box.y + box.h + MARGIN },
    { edge: "left", fraction: box.x + box.w + MARGIN },
    { edge: "right", fraction: 1 - box.x + MARGIN },
  ];
  const cheapest = options.reduce((best, option) => (option.fraction < best.fraction ? option : best));
  if (cheapest.fraction > MAX_CROP) return null;
  // Rounded up, so rounding never leaves a sliver of the watermark.
  return { edge: cheapest.edge, fraction: Math.ceil(cheapest.fraction * 1000 - 1e-6) / 1000 };
}

/**
 * The crop for one video, and whether it is on: the studio's confirmed box
 * unless the video's own agrees with it (a box that disagrees is a mistake,
 * unless there's no studio to disagree with), and this video's own choice
 * before the studio's.
 */
export function resolveLogoCrop(input: {
  videoBox: LogoBox | null;
  studioBox: LogoBox | null;
  videoHide: boolean | null;
  studioHide: boolean | null;
}): (LogoCrop & { hidden: boolean }) | null {
  const { videoBox, studioBox } = input;
  const box = studioBox ? (videoBox && boxesAgree(videoBox, studioBox) ? videoBox : studioBox) : videoBox;
  const crop = box ? cropFor(box) : null;
  if (!crop) return null;
  return { ...crop, hidden: input.videoHide ?? input.studioHide ?? false };
}

/** The crop for one video, as the player gets it; null when there's no watermark to crop. */
export async function logoCropFor(mediaItemId: number) {
  const [row] = await db
    .select({
      videoHide: mediaItems.hideLogo,
      studioBox: studios.logoBox,
      studioHide: studios.hideLogo,
      videoBox: videoLogos.box,
    })
    .from(mediaItems)
    .leftJoin(studios, eq(studios.id, mediaItems.studioId))
    .leftJoin(videoLogos, eq(videoLogos.mediaItemId, mediaItems.id))
    .where(eq(mediaItems.id, mediaItemId));
  if (!row) return null;
  return resolveLogoCrop(row);
}

/** Grabs one frame at a time, small and grey, at low priority. */
function grabFrame(file: string, seconds: number): Promise<GreyFrame | null> {
  return new Promise((resolve) => {
    const size = FRAME_WIDTH * FRAME_HEIGHT;
    const child = spawn(
      "ffmpeg",
      [
        "-nostdin", "-v", "error",
        // Before the input: a fast seek to the nearest keyframe, which is all
        // a spread of moments needs.
        "-ss", seconds.toFixed(2), "-i", file,
        "-map", "0:v:0", "-frames:v", "1", "-an", "-sn", "-dn",
        // Squeezed to one size whatever the shape: the box is kept as
        // fractions of the frame, which squeezing doesn't change.
        "-vf", `scale=${FRAME_WIDTH}:${FRAME_HEIGHT},format=gray`,
        "-f", "rawvideo", "-",
      ],
      { stdio: ["ignore", "pipe", "ignore"] },
    );
    try {
      if (child.pid) setPriority(child.pid, 19);
    } catch {
      // Not allowed here; it still runs, just at normal priority.
    }
    const chunks: Buffer[] = [];
    let length = 0;
    child.stdout.on("data", (chunk: Buffer) => {
      chunks.push(chunk);
      length += chunk.length;
    });
    const limit = setTimeout(() => child.kill("SIGKILL"), FRAME_TIMEOUT_MS);
    let settled = false;
    const finish = (frame: GreyFrame | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(limit);
      resolve(frame);
    };
    child.on("error", () => finish(null));
    child.on("close", (code) => {
      if (code !== 0 || length < size) return finish(null);
      const data = new Uint8Array(Buffer.concat(chunks, length).subarray(0, size));
      finish({ width: FRAME_WIDTH, height: FRAME_HEIGHT, data });
    });
  });
}

/** Frames spread across a video, leaving out the opening and closing titles. Stops if the machine gets busy. */
async function grabFrames(file: string, duration: number): Promise<GreyFrame[] | { busy: string }> {
  const frames: GreyFrame[] = [];
  for (let k = 0; k < FRAMES; k++) {
    if (k > 0 && k % BUSY_EVERY_FRAMES === 0) {
      const reason = await busyReason();
      if (reason) return { busy: reason };
    }
    const frame = await grabFrame(file, duration * (0.05 + (0.9 * k) / (FRAMES - 1)));
    if (frame) frames.push(frame);
  }
  return frames;
}

type Candidate = { id: number; duration: number; path: string; key: string };

/** Videos not checked yet, or checked with another file or an older version of the check. */
async function candidates(): Promise<Candidate[]> {
  const { rows } = await db.execute<{ id: number; duration: number; path: string; key: string }>(sql`
    select mi.id, mi.duration_seconds as duration, f.path, f.key
    from media_items mi
    join media_item_types t on t.id = mi.item_type_id and t.name = 'video'
    join lateral (
      select mf.path, ${CHECK_VERSION} || ':' || mf.size_bytes || ':' || extract(epoch from mf.mtime)::bigint as key
      from media_files mf where mf.media_item_id = mi.id order by mf.id limit 1
    ) f on true
    left join video_logos vl on vl.media_item_id = mi.id
    where mi.in_scope and mi.missing_since is null and mi.duration_seconds >= ${MIN_DURATION_SECONDS}
      and vl.frames_key is distinct from f.key
    order by mi.id`);
  return rows.map((r) => ({ id: Number(r.id), duration: Number(r.duration), path: r.path, key: r.key }));
}

/** Confirms or clears every studio's watermark from its videos' boxes. Exported for tests. */
export async function refreshStudioBoxes(): Promise<void> {
  const { rows } = await db.execute<{ studio_id: number; box: LogoBox }>(sql`
    select mi.studio_id, vl.box from video_logos vl
    join media_items mi on mi.id = vl.media_item_id
    where vl.box is not null and mi.studio_id is not null and mi.in_scope and mi.missing_since is null`);
  const byStudio = new Map<number, LogoBox[]>();
  for (const r of rows) {
    const id = Number(r.studio_id);
    byStudio.set(id, [...(byStudio.get(id) ?? []), r.box]);
  }
  const current = await db.select({ id: studios.id, logoBox: studios.logoBox }).from(studios);
  for (const studio of current) {
    const box = studioLogoBox(byStudio.get(studio.id) ?? []);
    if (JSON.stringify(box) === JSON.stringify(studio.logoBox ?? null)) continue;
    await db.update(studios).set({ logoBox: box }).where(eq(studios.id, studio.id));
  }
}

export type LogoOutcome = { checked: number; found: number; stoppedBecause: string | null };

let running: Promise<LogoOutcome> | null = null;

/** One pass over whatever needs checking. Exported for tests. */
export function runLogoPass(): Promise<LogoOutcome> {
  running ??= checkAll().finally(() => {
    running = null;
  });
  return running;
}

async function checkAll(): Promise<LogoOutcome> {
  const outcome: LogoOutcome = { checked: 0, found: 0, stoppedBecause: null };
  // One background job at a time on a small machine.
  if (imageQueueRunning()) return { ...outcome, stoppedBecause: "the visual index is working" };
  if (readingPassRunning()) return { ...outcome, stoppedBecause: "scene reading is working" };
  try {
    for (const c of await candidates()) {
      const reason = await busyReason();
      if (reason) return { ...outcome, stoppedBecause: reason };
      // A drive that isn't plugged in is tried again next time.
      if (!(await access(c.path).then(() => true, () => false))) continue;
      const frames = await grabFrames(c.path, c.duration);
      if ("busy" in frames) return { ...outcome, stoppedBecause: frames.busy };
      const { box } = findLogoBox(frames);
      const values = { box, framesKey: c.key, checkedAt: new Date() };
      await db
        .insert(videoLogos)
        .values({ mediaItemId: c.id, ...values })
        .onConflictDoUpdate({ target: videoLogos.mediaItemId, set: values });
      outcome.checked++;
      if (box) outcome.found++;
    }
    return outcome;
  } finally {
    // Whatever was checked before a stop still counts towards its studio.
    if (outcome.checked > 0) await refreshStudioBoxes();
  }
}

/** Checks in the background: a while after boot, then every twenty minutes. */
export function enableLogoDetection(): void {
  const tick = () =>
    void runLogoPass()
      .then((o) => {
        if (o.checked) console.info(`Logo detection: ${o.checked} videos checked, ${o.found} watermarks found`);
      })
      .catch((error) => console.error("Logo detection:", error));
  setTimeout(tick, FIRST_CHECK_MS).unref();
  setInterval(tick, CHECK_EVERY_MS).unref();
}
