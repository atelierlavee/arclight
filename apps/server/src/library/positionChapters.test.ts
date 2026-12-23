// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "../db/client.js";
import { mediaItemMarkers, positionChecks, studios, videoFrameEmbeddings, videoReadings } from "../db/schema.js";
import { resetBusyForTest } from "../ai/busy.js";
import { IMAGE_MODEL } from "../ai/clip.js";
import { resetDatabase, signIn, testApp } from "../test/harness.js";
import { makeItem, makeLibrary } from "../test/fixtures.js";
import {
  buildExampleSet,
  chaptersFrom,
  guessFrames,
  labelFrames,
  medianLengths,
  MIN_CHAPTERED_VIDEOS,
  positionOf,
  selfCheck,
  smooth,
  resetPositionsForTest,
  type ExampleVideo,
  type Frame,
} from "./positionChapters.js";
import { runReadingPass } from "./sceneReading.js";

const DIMS = 512;

/** A unit vector close to one axis, nudged a little by `seed` so no two frames are identical. */
function near(axis: number, seed: number): number[] {
  const v: number[] = Array.from({ length: DIMS }, (_, i) => (i === axis ? 1 : 0));
  v[(axis + 1 + (seed % 37)) % DIMS] += 0.05;
  v[(axis + 50 + (seed % 53)) % DIMS] += 0.03;
  const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0));
  return v.map((x) => x / n);
}

/** A mix of two axes in equal parts: a picture that could be either. */
function between(a: number, b: number): number[] {
  return Array.from({ length: DIMS }, (_, i) => (i === a || i === b ? Math.SQRT1_2 : 0));
}

let seed = 0;
const frameAt = (at: number, axis: number): Frame => ({ at, v: near(axis, seed++) });

describe("position names", () => {
  it("knows a position however it's spelled", () => {
    expect(positionOf("Missionary")).toBe("Missionary");
    expect(positionOf("Missionary - POV")).toBe("Missionary");
    expect(positionOf("Doggystyle - Standing")).toBe("Standing Doggystyle");
    expect(positionOf("Standing Doggystyle")).toBe("Standing Doggystyle");
    expect(positionOf("Doggy Style")).toBe("Doggystyle");
    expect(positionOf("Spooning")).toBe("Spoon");
    expect(positionOf("Riding")).toBe("Cowgirl");
    expect(positionOf("Reverse Riding")).toBe("Reverse Cowgirl");
    expect(positionOf("Prone Bone")).toBe("Prone Bone");
    expect(positionOf("Anal Doggystyle")).toBe("Doggystyle");
  });

  it("doesn't learn acts or vague names", () => {
    for (const title of ["Blowjob", "Blowjob - POV", "Facial", "Deep Throat", "Anal", "Pussy Licking", "Sex", "Kissing"]) {
      expect(positionOf(title)).toBeNull();
    }
  });
});

describe("labelled examples", () => {
  const video = (markers: ExampleVideo["markers"], frames: Frame[], duration = 1200): ExampleVideo => ({
    id: 1,
    studioId: null,
    duration,
    markers,
    frames,
  });

  it("labels frames inside a chapter and skips its edges", () => {
    const frames = [frameAt(2, 0), frameAt(50, 0), frameAt(98, 0), frameAt(150, 0)];
    const labelled = labelFrames(video([{ title: "Missionary", start: 0, end: 100 }], frames), new Map());
    expect(labelled.map((f) => [f.at, f.position])).toEqual([[50, "Missionary"]]);
  });

  it("caps a chapter with no end at its kind's usual length, so it doesn't swallow the credits", () => {
    const ended = [100, 120, 140].map((length) => ({ markers: [{ title: "Cowgirl", start: 0, end: length }] }));
    const medians = medianLengths(ended);
    expect(medians.get("Cowgirl")).toBe(120);
    const frames = [frameAt(60, 0), frameAt(500, 0), frameAt(1100, 0)];
    const labelled = labelFrames(video([{ title: "Cowgirl", start: 0, end: null }], frames), medians);
    expect(labelled.map((f) => f.at)).toEqual([60]);
  });

  it("leaves out frames during an act, or inside two positions at once", () => {
    const frames = [frameAt(50, 0), frameAt(250, 0), frameAt(450, 0)];
    const labelled = labelFrames(
      video(
        [
          { title: "Missionary", start: 0, end: 200 },
          { title: "Blowjob", start: 200, end: 300 },
          { title: "Missionary", start: 400, end: 500 },
          { title: "Cowgirl", start: 420, end: 480 },
        ],
        frames,
      ),
      new Map(),
    );
    expect(labelled.map((f) => f.at)).toEqual([50]);
  });

  it("drops positions with too few examples", () => {
    const videos: ExampleVideo[] = Array.from({ length: 6 }, (_, i) => ({
      id: i + 1,
      studioId: null,
      duration: 1000,
      markers: [
        { title: "Missionary", start: 0, end: 500 },
        // Only a couple of frames each: not enough to learn.
        { title: "Lotus", start: 500, end: 560 },
      ],
      frames: [
        ...Array.from({ length: 10 }, (_, k) => frameAt(20 + k * 40, 0)),
        frameAt(520, 1),
        frameAt(540, 1),
      ],
    }));
    const set = buildExampleSet(videos);
    expect(set.positions).toEqual(["Missionary"]);
    expect(set.count).toBe(60);
  });
});

/** Videos teaching positions: each position on its own axis unless told otherwise. */
function teachingVideos(spec: { position: string; axis: number | (() => number[]); videos: number; studio?: (i: number) => number | null }[]): ExampleVideo[] {
  let id = 0;
  return spec.flatMap(({ position, axis, videos, studio }) =>
    Array.from({ length: videos }, (_, i) => {
      id++;
      return {
        id,
        studioId: studio ? studio(i) : null,
        duration: 600,
        markers: [{ title: position, start: 0, end: 600 }],
        frames: Array.from({ length: 8 }, (_, k) => ({
          at: 30 + k * 60,
          v: typeof axis === "number" ? near(axis, seed++) : axis(),
        })),
      };
    }),
  );
}

describe("the self-check", () => {
  it("trusts positions it tells apart and not ones it can't", async () => {
    const set = buildExampleSet(
      teachingVideos([
        { position: "Missionary", axis: 0, videos: 8 },
        { position: "Doggystyle", axis: 1, videos: 8 },
        // Two positions that look exactly alike to the model.
        { position: "Cowgirl", axis: () => between(2, 3), videos: 8 },
        { position: "Reverse Cowgirl", axis: () => between(2, 3), videos: 8 },
      ]),
    );
    const results = Object.fromEntries((await selfCheck(set)).map((r) => [r.position, r]));
    expect(results.Missionary.recognised).toBe(true);
    expect(results.Doggystyle.recognised).toBe(true);
    expect(results.Cowgirl.recognised).toBe(false);
    expect(results["Reverse Cowgirl"].recognised).toBe(false);
  });

  it("doesn't trust a position only one studio shows", async () => {
    const set = buildExampleSet(
      teachingVideos([
        { position: "Missionary", axis: 0, videos: 8 },
        { position: "Doggystyle", axis: 1, videos: 8 },
        { position: "Ballerina", axis: 4, videos: 8, studio: () => 77 },
      ]),
    );
    const ballerina = (await selfCheck(set)).find((r) => r.position === "Ballerina")!;
    expect(ballerina.precisionVideo).toBe(1);
    expect(ballerina.precisionStudio).toBe(0);
    expect(ballerina.recognised).toBe(false);
  });

  it("never learns a video from its own frames", () => {
    const set = buildExampleSet(teachingVideos([{ position: "Missionary", axis: 0, videos: 5 }]));
    const own = { at: 30, v: near(0, 1) };
    const fromItself = guessFrames(set, [own], new Set(["Missionary"]), 1);
    expect(fromItself).toEqual(["Missionary"]);
    // Every example is its own video: leave them all out and nothing is left to vote.
    const onlyOne = buildExampleSet(teachingVideos([{ position: "Missionary", axis: 0, videos: 5 }]).slice(0, 1));
    expect(guessFrames(onlyOne, [own], new Set(["Missionary"]), 1)).toEqual([null]);
  });
});

describe("chapters from positions", () => {
  const noCut = () => [];
  const frames = (ats: number[]) => ats.map((at) => frameAt(at, 0));

  it("smooths a lone frame that disagrees with both neighbours", () => {
    expect(smooth(["A", "A", "B", "A", null, null, "A"])).toEqual(["A", "A", "A", "A", null, null, "A"]);
  });

  it("makes a chapter of each run and folds short runs into the longer neighbour", () => {
    // The lone Cowgirl frame makes a 15-second run: folded into Doggystyle, the longer side.
    const at = [0, 60, 120, 180, 190, 210, 300, 360, 420];
    const labels = ["Missionary", "Missionary", "Missionary", "Missionary", "Cowgirl", "Doggystyle", "Doggystyle", "Doggystyle", "Doggystyle"];
    expect(chaptersFrom(frames(at), labels, 480, noCut)).toEqual([
      { start: 0, end: 185, label: "Missionary" },
      { start: 185, end: 480, label: "Doggystyle" },
    ]);
  });

  it("cuts unrecognised stretches by the picture and leaves them unnamed", () => {
    const at = [0, 60, 120, 180, 240, 300, 360];
    const labels = [null, null, null, null, "Missionary", "Missionary", "Missionary"];
    const cut = (f: Frame[], length: number) => [
      { start: 0, end: 100 },
      { start: 100, end: length },
    ];
    expect(chaptersFrom(frames(at), labels, 420, cut)).toEqual([
      { start: 0, end: 100, label: null },
      { start: 100, end: 210, label: null },
      { start: 210, end: 420, label: "Missionary" },
    ]);
  });

  it("gives a video that's one thing throughout no chapters", () => {
    expect(chaptersFrom(frames([0, 100, 200]), [null, null, null], 300, noCut)).toEqual([]);
  });
});

describe("in the library", () => {
  let app: FastifyInstance;
  let cookie: string;
  let libraryId: number;

  beforeAll(async () => {
    app = await testApp();
  });
  beforeEach(async () => {
    await resetDatabase();
    cookie = await signIn();
    ({ libraryId } = await makeLibrary());
    process.env.OLLAMA_URL = "http://127.0.0.1:1";
    resetBusyForTest();
    resetPositionsForTest();
  });
  afterEach(() => {
    delete process.env.OLLAMA_URL;
  });

  const get = (url: string) => app.inject({ method: "GET", url, headers: { cookie } });

  async function video(
    title: string,
    duration: number,
    markers: { title: string; start: number; end: number | null }[],
    frames: Frame[],
    studioId: number | null = null,
  ): Promise<number> {
    const id = await makeItem(libraryId, { title, durationSeconds: duration, studioId });
    if (markers.length) {
      await db.insert(mediaItemMarkers).values(markers.map((m) => ({ mediaItemId: id, title: m.title, startSeconds: m.start, endSeconds: m.end })));
    }
    await db.insert(videoFrameEmbeddings).values(frames.map((f) => ({ mediaItemId: id, atSeconds: f.at, model: IMAGE_MODEL, embedding: f.v })));
    return id;
  }

  /** Missionary then Doggystyle in every one, a blowjob between, and Spoon from a single studio. */
  async function teachingLibrary(count: number) {
    const [studio] = await db.insert(studios).values({ name: "Spoon House" }).returning();
    for (let i = 0; i < count; i++) {
      await video(
        `Example ${i}`,
        700,
        [
          { title: "Missionary", start: 0, end: 300 },
          { title: "Blowjob", start: 300, end: 400 },
          // No end: runs to the end of the video.
          { title: "Doggy Style", start: 400, end: null },
        ],
        [
          ...[20, 80, 140, 200, 260].map((at) => frameAt(at, 10)),
          ...[320, 380].map((at) => frameAt(at, 12)),
          ...[420, 480, 540, 600, 660].map((at) => frameAt(at, 11)),
        ],
      );
    }
    for (let i = 0; i < 6; i++) {
      await video(`Spoon ${i}`, 600, [{ title: "Spooning", start: 0, end: 600 }], [30, 120, 210, 300, 390, 480, 570].map((at) => frameAt(at, 14)), studio.id);
    }
  }

  it("names an unchaptered video's chapters by position, and only positions it trusts", async () => {
    await teachingLibrary(MIN_CHAPTERED_VIDEOS);
    const id = await video(
      "No Chapters",
      900,
      [],
      [
        ...[0, 60, 120, 180, 240].map((at) => frameAt(at, 10)),
        ...[300, 360, 420, 480, 540].map((at) => frameAt(at, 11)),
        // Spoon is in the examples but its only studio fails the check.
        ...[600, 660, 720, 780, 840].map((at) => frameAt(at, 14)),
      ],
    );
    await runReadingPass();

    const res = (await get(`/api/media-items/${id}/markers`)).json();
    expect(res.source).toBe("read");
    expect(res.markers.map((m: { title: string; startSeconds: number }) => [m.title, m.startSeconds])).toEqual([
      ["Missionary", 0],
      ["Doggystyle", 270],
      ["Part 3", 570],
    ]);

    const checks = await db.select().from(positionChecks);
    expect(checks.find((c) => c.position === "Spoon")?.recognised).toBe(false);
    expect(checks.find((c) => c.position === "Missionary")?.recognised).toBe(true);

    const status = (await get("/api/ai/positions")).json().positions;
    expect(status.chapteredVideos).toBe(MIN_CHAPTERED_VIDEOS + 6);
    expect(status.positions.filter((p: { recognised: boolean }) => p.recognised).map((p: { name: string }) => p.name).sort()).toEqual([
      "Doggystyle",
      "Missionary",
    ]);
  });

  it("names nothing with too few chaptered videos", async () => {
    await teachingLibrary(5);
    const id = await video("No Chapters", 600, [], [
      ...[0, 60, 120, 180, 240].map((at) => frameAt(at, 10)),
      ...[300, 360, 420, 480, 540].map((at) => frameAt(at, 11)),
    ]);
    await runReadingPass();
    const titles = (await get(`/api/media-items/${id}/markers`)).json().markers.map((m: { title: string }) => m.title);
    expect(titles).toEqual(["Part 1", "Part 2"]);
    expect(await db.select().from(positionChecks)).toEqual([]);
  });

  it("lets ThePornDB's chapters win over positions", async () => {
    await teachingLibrary(MIN_CHAPTERED_VIDEOS);
    const id = await video("Has Its Own", 600, [], [
      ...[0, 60, 120, 180, 240].map((at) => frameAt(at, 10)),
      ...[300, 360, 420, 480, 540].map((at) => frameAt(at, 11)),
    ]);
    await runReadingPass();
    await db.insert(mediaItemMarkers).values({ mediaItemId: id, title: "Kissing", startSeconds: 5, endSeconds: null });
    const res = (await get(`/api/media-items/${id}/markers`)).json();
    expect(res.source).toBe("tpdb");
    expect(res.markers.map((m: { title: string }) => m.title)).toEqual(["Kissing"]);
  });

  it("reads old chapters named after rooms again, without the rooms", async () => {
    const id = await video("Old Reading", 600, [], [
      ...[0, 60, 120, 180, 240].map((at) => frameAt(at, 20)),
      ...[300, 360, 420, 480, 540].map((at) => frameAt(at, 21)),
    ]);
    await runReadingPass();
    // As a reading from before position chapters left it: room names, no positions key.
    await db
      .update(videoReadings)
      .set({ chapters: [{ start: 0, end: 270, label: "Bedroom" }, { start: 270, end: 600, label: "Shower" }], positionsKey: null })
      .where(eq(videoReadings.mediaItemId, id));

    expect((await runReadingPass()).chapters).toBe(1);
    const titles = (await get(`/api/media-items/${id}/markers`)).json().markers.map((m: { title: string }) => m.title);
    expect(titles).toEqual(["Part 1", "Part 2"]);
  });
});
