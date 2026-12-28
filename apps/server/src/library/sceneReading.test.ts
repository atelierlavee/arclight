// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { execFile } from "node:child_process";
import { mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "../db/client.js";
import { fireMarks, mediaItemMarkers, videoFrameEmbeddings, videoReadings } from "../db/schema.js";
import { notePlayback, resetBusyForTest } from "../ai/busy.js";
import { IMAGE_MODEL } from "../ai/clip.js";
import { resetDatabase, signIn, testApp } from "../test/harness.js";
import { attachFile, makeItem, makeLibrary, ownerProfileId } from "../test/fixtures.js";
import {
  cutChapters,
  EVEN_TARGET_DB,
  evenGainDb,
  HEAT_BUCKETS,
  levelOf,
  LoudnessMeter,
  predictHeat,
  runReadingPass,
  type Frame,
} from "./sceneReading.js";
import { resetPositionsForTest } from "./positionChapters.js";

const axis = (n: number) => Array.from({ length: 512 }, (_, i) => (i === n ? 1 : 0));

const run = promisify(execFile);
const at = (seconds: number, n: number): Frame => ({ at: seconds, v: axis(n) });
// Distinct pictures, each on its own axis: what they show doesn't matter here.
const look = { bedroom: 2, shower: 4, pool: 6, kitchen: 9 };

describe("cutting chapters", () => {
  it("cuts where the picture changes", () => {
    const frames = [
      ...[0, 40, 80, 120, 160, 200, 240, 280].map((s) => at(s, 0)),
      ...[300, 340, 380, 420, 460, 500, 540, 580].map((s) => at(s, 1)),
      ...[600, 640, 680, 720, 760, 800, 840, 880].map((s) => at(s, 2)),
    ];
    const chapters = cutChapters(frames, 900);
    expect(chapters.map(({ start, end }) => [start, end])).toEqual([
      [0, 290],
      [290, 590],
      [590, 900],
    ]);
  });

  it("folds a brief cut-away back into the chapter around it", () => {
    const frames = [at(0, 0), at(100, 0), at(190, 0), at(200, 5), at(210, 0), at(400, 0), at(500, 1), at(700, 1)];
    expect(cutChapters(frames, 800).map((c) => c.start)).toEqual([0, 450]);
  });

  it("gives one long shot no chapters at all", () => {
    expect(cutChapters([at(0, 0), at(300, 0), at(600, 0)], 900)).toEqual([]);
  });

  it("keeps to ten chapters however busy the video", () => {
    const frames = Array.from({ length: 30 }, (_, i) => at(i * 120, i % 15));
    const chapters = cutChapters(frames, 3600);
    expect(chapters.length).toBeLessThanOrEqual(10);
    expect(chapters.length).toBeGreaterThan(1);
    expect(chapters[0].start).toBe(0);
    expect(chapters.at(-1)!.end).toBe(3600);
  });
});

describe("loudness", () => {
  /** A second at rate 100 of a square wave this loud. */
  const pcm = (amplitude: number, samples: number) => {
    const buffer = Buffer.alloc(samples * 2);
    for (let i = 0; i < samples; i++) buffer.writeInt16LE(i % 2 ? amplitude : -amplitude, i * 2);
    return buffer;
  };

  it("hears the loud half as louder, however the pipe splits the bytes", () => {
    const sound = Buffer.concat([pcm(100, 500), pcm(10_000, 500)]);
    const whole = new LoudnessMeter(10, 100);
    whole.push(sound);
    const split = new LoudnessMeter(10, 100);
    split.push(sound.subarray(0, 333));
    split.push(sound.subarray(333, 1001));
    split.push(sound.subarray(1001));
    const curve = whole.result()!;
    expect(curve).toHaveLength(HEAT_BUCKETS);
    expect(curve[HEAT_BUCKETS - 1] - curve[0]).toBeGreaterThan(30);
    expect(split.result()).toEqual(curve);
  });

  it("reports silence as no sound", () => {
    const meter = new LoudnessMeter(10, 100);
    meter.push(Buffer.alloc(2000));
    expect(meter.result()).toBeNull();
  });
});

describe("even volume", () => {
  const flat = (db: number) => new Array(HEAT_BUCKETS).fill(db);

  it("takes a steady video's level as its loudness", () => {
    expect(levelOf(flat(-26))).toBeCloseTo(-26, 1);
    expect(evenGainDb(flat(-26))).toBeCloseTo(EVEN_TARGET_DB + 26, 1);
  });

  it("ignores silence and the quiet stretches", () => {
    // A third silent, a little whispering, the rest at -18: the level is the loud part's.
    const curve = [...new Array(15).fill(-90), ...new Array(5).fill(-50), ...new Array(30).fill(-18)];
    expect(levelOf(curve)).toBeGreaterThan(-20);
    expect(levelOf(curve)).toBeLessThan(-17);
  });

  it("averages as power, so the loud stretches count for more", () => {
    const curve = [...new Array(25).fill(-30), ...new Array(25).fill(-10)];
    // The plain mean of the loudest 70% would be about -18.6 dB.
    expect(levelOf(curve)).toBeGreaterThan(-15);
  });

  it("keeps the gain within 12 dB either way", () => {
    expect(evenGainDb(flat(-60))).toBe(12);
    expect(evenGainDb(flat(-1))).toBe(-12);
  });

  it("gives no gain for an unread or silent video", () => {
    expect(levelOf(null)).toBeNull();
    expect(evenGainDb(null)).toBeNull();
    expect(evenGainDb(undefined)).toBeNull();
    expect(evenGainDb([])).toBeNull();
    expect(evenGainDb(flat(-90))).toBeNull();
  });
});

describe("predicting heat", () => {
  it("runs hot where the picture looks like your fire marks", () => {
    const heat = predictHeat({ frames: [at(0, 0), at(500, 1)], target: axis(1), loudness: null, duration: 1000 })!;
    expect(heat).toHaveLength(HEAT_BUCKETS);
    expect(heat[40]).toBe(100);
    expect(heat[10]).toBe(0);
  });

  it("goes by the sound alone without fire marks", () => {
    const loudness = Array.from({ length: HEAT_BUCKETS }, (_, b) => -40 + b * 0.5);
    const heat = predictHeat({ frames: [], target: null, loudness, duration: 1000 })!;
    expect(heat[45]).toBeGreaterThan(heat[5]);
  });

  it("says nothing when nothing stands out", () => {
    expect(predictHeat({ frames: [at(0, 0), at(500, 0)], target: axis(0), loudness: null, duration: 1000 })).toBeNull();
    expect(predictHeat({ frames: [], target: null, loudness: new Array(HEAT_BUCKETS).fill(-30), duration: 1000 })).toBeNull();
  });
});

describe("reading the library", () => {
  let app: FastifyInstance;
  let cookie: string;
  let libraryId: number;
  let rootId: number;
  const scratch = path.join(tmpdir(), `scene-reading-test-${process.pid}`);

  beforeAll(async () => {
    app = await testApp();
    await mkdir(scratch, { recursive: true });
  });
  beforeEach(async () => {
    await resetDatabase();
    cookie = await signIn();
    ({ libraryId, rootId } = await makeLibrary());
    process.env.OLLAMA_URL = "http://127.0.0.1:1";
    resetBusyForTest();
    resetPositionsForTest();
  });
  afterEach(() => {
    delete process.env.OLLAMA_URL;
  });
  afterAll(async () => {
    await rm(scratch, { recursive: true, force: true });
  });

  const get = (url: string) => app.inject({ method: "GET", url, headers: { cookie } });

  async function framesFor(id: number, frames: Frame[]) {
    await db.insert(videoFrameEmbeddings).values(frames.map((f) => ({ mediaItemId: id, atSeconds: f.at, model: IMAGE_MODEL, embedding: f.v })));
  }

  /** A bedroom first half and a shower second half. */
  async function twoRoomVideo(title = "Two Rooms"): Promise<number> {
    const id = await makeItem(libraryId, { title, durationSeconds: 600 });
    await framesFor(id, [
      ...[0, 60, 120, 180, 240].map((s) => at(s, look.bedroom)),
      ...[300, 360, 420, 480, 540].map((s) => at(s, look.shower)),
    ]);
    return id;
  }

  it("cuts chapters from the picture, unnamed without positions, where ThePornDB has none", async () => {
    const id = await twoRoomVideo();
    expect((await runReadingPass()).chapters).toBe(1);

    const res = await get(`/api/media-items/${id}/markers`);
    expect(res.json().source).toBe("read");
    expect(res.json().markers.map((m: { title: string; startSeconds: number }) => [m.title, m.startSeconds])).toEqual([
      ["Part 1", 0],
      ["Part 2", 270],
    ]);

    // A read chapter can be a favourite like any other.
    const fav = await app.inject({
      method: "PUT",
      url: `/api/media-items/${id}/chapters/favorite`,
      headers: { cookie },
      payload: { startSeconds: 270, favorite: true },
    });
    expect(fav.statusCode).toBe(200);
    expect((await get(`/api/media-items/${id}/markers`)).json().markers[1].isFavorite).toBe(true);

    // Nothing new: nothing read again.
    expect((await runReadingPass()).chapters).toBe(0);
  });

  it("lets ThePornDB's chapters win", async () => {
    const id = await twoRoomVideo();
    await runReadingPass();
    await db.insert(mediaItemMarkers).values({ mediaItemId: id, title: "Kissing", startSeconds: 12, endSeconds: null });
    const res = (await get(`/api/media-items/${id}/markers`)).json();
    expect(res.source).toBe("tpdb");
    expect(res.markers.map((m: { title: string }) => m.title)).toEqual(["Kissing"]);
  });

  it("reads chapters again when the video is re-indexed", async () => {
    const id = await twoRoomVideo();
    await runReadingPass();
    await db.delete(videoFrameEmbeddings).where(eq(videoFrameEmbeddings.mediaItemId, id));
    await framesFor(id, [0, 100, 200, 300, 400, 500].map((s) => at(s, look.pool)));
    expect((await runReadingPass()).chapters).toBe(1);
    expect((await get(`/api/media-items/${id}/markers`)).json().markers).toEqual([]);
  });

  it("waits while a video plays", async () => {
    await twoRoomVideo();
    notePlayback();
    const outcome = await runReadingPass();
    expect(outcome.stoppedBecause).toBe("a video is playing");
    expect(outcome.chapters).toBe(0);
  });

  it("reads the sound once and guesses heat from it, until real replays exist", async () => {
    const file = path.join(scratch, "quiet-then-loud.m4a");
    await run("ffmpeg", [
      "-y", "-v", "error",
      "-f", "lavfi", "-i", "sine=frequency=440:duration=10,volume=0.01",
      "-f", "lavfi", "-i", "sine=frequency=440:duration=10",
      "-filter_complex", "[0:a][1:a]concat=n=2:v=0:a=1",
      file,
    ]);
    const id = await makeItem(libraryId, { title: "Builds Up", durationSeconds: 20 });
    await attachFile(id, rootId, file, "sound-hash");

    expect((await runReadingPass()).sounds).toBe(1);
    const [reading] = await db.select().from(videoReadings).where(eq(videoReadings.mediaItemId, id));
    expect(reading.loudnessDone).toBe(true);
    expect(reading.loudness![40] - reading.loudness![10]).toBeGreaterThan(20);
    expect((await runReadingPass()).sounds).toBe(0);

    // Even volume: the detail carries the gain worked out from the curve.
    const detail = (await get(`/api/media-items/${id}`)).json();
    expect(detail.gainDb).toBe(evenGainDb(reading.loudness));
    expect(typeof detail.gainDb).toBe("number");

    const heat = (await get(`/api/media-items/${id}/heatmap`)).json();
    expect(heat.predicted[40]).toBeGreaterThan(heat.predicted[10]);
  });

  it("leaves a video whose sound isn't read without a gain", async () => {
    const id = await makeItem(libraryId, { title: "Unread", durationSeconds: 60 });
    expect((await get(`/api/media-items/${id}`)).json().gainDb).toBeNull();
  });

  it("learns hot pictures from this profile's fire marks", async () => {
    const profile = await ownerProfileId();
    // Three marks on other videos, each on a pool shot.
    for (const title of ["A", "B", "C"]) {
      const other = await makeItem(libraryId, { title, durationSeconds: 300 });
      await framesFor(other, [at(0, look.pool)]);
      await db.insert(fireMarks).values({ profileId: profile, mediaItemId: other, positionSeconds: 5 });
    }
    const id = await makeItem(libraryId, { title: "Ends By The Pool", durationSeconds: 1000 });
    await framesFor(id, [at(0, look.kitchen), at(500, look.pool)]);

    const heat = (await get(`/api/media-items/${id}/heatmap`)).json();
    expect(heat.predicted[45]).toBe(100);
    expect(heat.predicted[5]).toBe(0);
  });
});
