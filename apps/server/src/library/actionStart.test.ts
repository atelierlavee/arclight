// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "../db/client.js";
import { mediaItemMarkers, videoFrameEmbeddings, videoReadings } from "../db/schema.js";
import { resetBusyForTest } from "../ai/busy.js";
import { IMAGE_MODEL } from "../ai/clip.js";
import { resetDatabase, signIn, testApp } from "../test/harness.js";
import { makeItem, makeLibrary } from "../test/fixtures.js";
import {
  acceptAction,
  actionFromChapters,
  actionFromFrames,
  chapterKind,
  checkActionCentres,
  chooseAction,
  readAction,
  resetActionForTest,
} from "./actionStart.js";
import { resetPositionsForTest } from "./positionChapters.js";
import { runReadingPass, type Frame } from "./sceneReading.js";

const DIMS = 512;
/** A unit vector close to one axis, nudged by `seed` so no two frames are identical. */
function near(axis: number, seed = 0): number[] {
  const v: number[] = Array.from({ length: DIMS }, (_, i) => (i === axis ? 1 : 0));
  v[(axis + 1 + (seed % 5)) % DIMS] += 0.05;
  const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0));
  return v.map((x) => x / n);
}
// Two looks: what talking looks like and what contact looks like.
const SETUP = 2;
const CONTACT = 7;
const frame = (at: number, axis: number): Frame => ({ at, v: near(axis, at) });
const chapter = (title: string, start: number, end: number | null = null) => ({ title, start, end });

describe("chapter words", () => {
  it("tells contact from setup, however it's written", () => {
    for (const title of ["Blowjob", "Blow Job", "BJ", "Deepthroat", "Pussy Licking", "Rimming", "69", "Reverse Cowgirl", "Doggy Style", "Kissing and Blowjob"]) {
      expect([title, chapterKind(title)]).toEqual([title, "contact"]);
    }
    for (const title of ["Intro", "Interview", "Kissing", "Making Out", "Undressing", "Striptease", "Posing"]) {
      expect([title, chapterKind(title)]).toEqual([title, "setup"]);
    }
    expect(chapterKind("Scene 1")).toBeNull();
    expect(chapterKind("Facial")).toBeNull();
  });

  it("picks the first contact chapter", () => {
    expect(actionFromChapters([{ title: "Intro", start: 0 }, { title: "Blowjob", start: 240 }, { title: "Missionary", start: 600 }])).toBe(240);
    expect(actionFromChapters([{ title: "Kissing", start: 30 }, { title: "Undressing", start: 150 }, { title: "Cowgirl", start: 400 }])).toBe(400);
    // Order of the list doesn't matter, only start times.
    expect(actionFromChapters([{ title: "Missionary", start: 600 }, { title: "Intro", start: 0 }, { title: "Handjob", start: 300 }])).toBe(300);
  });

  it("takes an unknown title only when everything before it is setup", () => {
    expect(actionFromChapters([{ title: "Scene 1", start: 90 }])).toBeNull();
    expect(actionFromChapters([{ title: "Intro", start: 0 }, { title: "Sex", start: 200 }])).toBe(200);
    expect(actionFromChapters([{ title: "Scene 1", start: 0 }, { title: "Something", start: 200 }])).toBeNull();
    expect(actionFromChapters([])).toBeNull();
  });
});

describe("limits", () => {
  it("keeps a point only between the first minute and 60% of the video", () => {
    expect(acceptAction(59, 1000)).toBeNull();
    expect(acceptAction(60, 1000)).toBe(60);
    expect(acceptAction(600, 1000)).toBe(600);
    expect(acceptAction(601, 1000)).toBeNull();
    expect(acceptAction(null, 1000)).toBeNull();
    // An unknown length only has the lower limit.
    expect(acceptAction(3000, null)).toBe(3000);
  });
});

describe("the picture", () => {
  const centres = { contact: near(CONTACT), setup: near(SETUP) };

  it("finds the first long stretch that looks like contact", () => {
    const frames = [0, 40, 80, 120, 160].map((at) => frame(at, SETUP)).concat([200, 240, 280, 320].map((at) => frame(at, CONTACT)));
    expect(actionFromFrames(frames, centres, 400)).toBe(200);
  });

  it("passes over a brief contact-looking moment and a lone cut-away", () => {
    const frames = [
      frame(0, SETUP),
      frame(60, CONTACT), // a single frame between two setup ones: smoothed away
      frame(70, SETUP),
      frame(100, SETUP),
      frame(150, CONTACT),
      frame(155, CONTACT),
      frame(165, SETUP), // fifteen seconds of contact: too short to count
      frame(200, SETUP),
      frame(300, CONTACT),
      frame(330, CONTACT),
      frame(340, SETUP), // a cut-away inside the action
      frame(350, CONTACT),
    ];
    expect(actionFromFrames(frames, centres, 500)).toBe(300);
  });

  it("finds nothing in frames that are neither", () => {
    expect(actionFromFrames([0, 100, 200].map((at) => frame(at, 11)), centres, 300)).toBeNull();
  });
});

/** An example video: setup until `contactAt`, contact after, chapters saying so. */
function example(contactAt: number, pictureAt = contactAt, duration = 900) {
  return {
    duration,
    markers: [chapter("Intro", 0, contactAt), chapter("Blowjob", contactAt, duration)],
    frames: Array.from({ length: duration / 30 }, (_, i) => frame(i * 30, i * 30 < pictureAt ? SETUP : CONTACT)),
  };
}

describe("the self-check", () => {
  it("uses the picture when held-out guesses land near ThePornDB's start", () => {
    const check = checkActionCentres(Array.from({ length: 30 }, (_, i) => example(120 + i * 10)));
    expect(check.videos).toBe(30);
    expect(check.answered).toBe(30);
    expect(check.hits).toBe(30);
    expect(check.enabled).toBe(true);
  });

  it("stays off with too few chaptered videos", () => {
    expect(checkActionCentres(Array.from({ length: 10 }, () => example(150))).enabled).toBe(false);
  });

  it("stays off when the picture is too often wrong", () => {
    // The picture changes minutes before the chapters say contact starts,
    // in a stretch no chapter covers, so every guess lands far too early.
    const videos = Array.from({ length: 30 }, () => ({
      duration: 900,
      markers: [chapter("Intro", 0, 100), chapter("Blowjob", 400, 900)],
      frames: Array.from({ length: 30 }, (_, i) => frame(i * 30, i * 30 < 100 ? SETUP : CONTACT)),
    }));
    const check = checkActionCentres(videos);
    expect(check.answered).toBe(30);
    expect(check.hits).toBe(0);
    expect(check.enabled).toBe(false);
  });

  it("stays off when setup and contact look the same", () => {
    const check = checkActionCentres(Array.from({ length: 30 }, () => example(150, 0)));
    expect(check.enabled).toBe(false);
  });
});

describe("choosing a point", () => {
  const centres = { contact: near(CONTACT), setup: near(SETUP) };
  const pictureFrames = [0, 60, 120, 180].map((at) => frame(at, SETUP)).concat([240, 300, 360].map((at) => frame(at, CONTACT)));
  const positionChapters = [
    { start: 0, end: 400, label: null },
    { start: 400, end: 1000, label: "Missionary" },
  ];

  it("reads ThePornDB's chapters first, then the picture, then the first position", () => {
    const base = { frames: pictureFrames, chapters: positionChapters, duration: 1000, centres };
    expect(readAction({ ...base, markers: [{ title: "Intro", start: 0 }, { title: "Blowjob", start: 180 }] })).toEqual({ start: 180, source: "tpdb" });
    expect(readAction({ ...base, markers: [] })).toEqual({ start: 240, source: "picture" });
    // With the picture step off, or ThePornDB chapters that name no contact.
    expect(readAction({ ...base, markers: [], centres: null })).toEqual({ start: 400, source: "position" });
    expect(readAction({ ...base, markers: [{ title: "Scene 1", start: 0 }] })).toEqual({ start: 400, source: "position" });
    expect(readAction({ ...base, markers: [], centres: null, chapters: [] })).toBeNull();
  });

  it("gives no point when the first one found is outside the limits", () => {
    const base = { frames: pictureFrames, chapters: positionChapters, duration: 1000, centres };
    expect(readAction({ ...base, markers: [{ title: "Blowjob", start: 20 }] })).toBeNull();
    expect(readAction({ ...base, markers: [], duration: 350 })).toBeNull();
  });

  it("lets a point set by hand override everything", () => {
    const markers = [{ title: "Blowjob", start: 300 }];
    const stored = { start: 200, source: "picture" };
    expect(chooseAction({ manual: 30, markers, stored, duration: 1000 })).toEqual({ start: 30, source: "manual" });
    expect(chooseAction({ manual: null, markers, stored, duration: 1000 })).toEqual({ start: 300, source: "tpdb" });
    expect(chooseAction({ manual: null, markers: [], stored, duration: 1000 })).toEqual({ start: 200, source: "picture" });
    // A stored ThePornDB answer is the live chapters' to give.
    expect(chooseAction({ manual: null, markers: [], stored: { start: 300, source: "tpdb" }, duration: 1000 })).toBeNull();
    expect(chooseAction({ manual: null, markers: [], stored: null, duration: 1000 })).toBeNull();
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
    resetActionForTest();
  });
  afterEach(() => {
    delete process.env.OLLAMA_URL;
  });

  const get = (url: string) => app.inject({ method: "GET", url, headers: { cookie } });

  async function video(title: string, duration: number, markers: ReturnType<typeof chapter>[], frames: Frame[]) {
    const id = await makeItem(libraryId, { title, durationSeconds: duration });
    if (markers.length) {
      await db.insert(mediaItemMarkers).values(markers.map((m) => ({ mediaItemId: id, title: m.title, startSeconds: m.start, endSeconds: m.end })));
    }
    await db.insert(videoFrameEmbeddings).values(frames.map((f) => ({ mediaItemId: id, atSeconds: f.at, model: IMAGE_MODEL, embedding: f.v })));
    return id;
  }

  async function teachingLibrary(count: number) {
    for (let i = 0; i < count; i++) {
      const { duration, markers, frames } = example(120 + i * 5);
      await video(`Example ${i}`, duration, markers, frames);
    }
  }

  /** No chapters: talking for three minutes, then contact. */
  const unchaptered = () =>
    video("No Chapters", 1200, [], Array.from({ length: 20 }, (_, i) => frame(i * 60, i * 60 < 180 ? SETUP : CONTACT)));

  it("guesses from the picture once the self-check trusts it, and the markers carry it", async () => {
    await teachingLibrary(30);
    const id = await unchaptered();
    const outcome = await runReadingPass();
    expect(outcome.actions).toBeGreaterThan(0);

    const [reading] = await db.select().from(videoReadings).where(eq(videoReadings.mediaItemId, id));
    expect([reading.actionStart, reading.actionSource]).toEqual([180, "picture"]);
    expect((await get(`/api/media-items/${id}/markers`)).json().action).toEqual({ start: 180, source: "picture" });

    // The chaptered examples get theirs from ThePornDB, live.
    const [first] = await db.select({ id: mediaItemMarkers.mediaItemId }).from(mediaItemMarkers).limit(1);
    expect((await get(`/api/media-items/${first.id}/markers`)).json().action.source).toBe("tpdb");

    // Nothing changed: nothing read again.
    expect((await runReadingPass()).actions).toBe(0);
  });

  it("doesn't use the picture with too few examples to check it", async () => {
    await teachingLibrary(5);
    const id = await unchaptered();
    await runReadingPass();
    const [reading] = await db.select().from(videoReadings).where(eq(videoReadings.mediaItemId, id));
    expect(reading.actionStart).toBeNull();
    expect((await get(`/api/media-items/${id}/markers`)).json().action).toBeNull();
  });

  it("reads the guess again when the video's chapters change", async () => {
    const id = await video("Gets Chapters", 1000, [], [0, 100, 200, 300].map((at) => frame(at, SETUP)));
    await runReadingPass();
    expect((await runReadingPass()).actions).toBe(0);
    await db.insert(mediaItemMarkers).values([
      { mediaItemId: id, title: "Intro", startSeconds: 0, endSeconds: null },
      { mediaItemId: id, title: "Blowjob", startSeconds: 250, endSeconds: null },
    ]);
    expect((await runReadingPass()).actions).toBe(1);
    const [reading] = await db.select().from(videoReadings).where(eq(videoReadings.mediaItemId, id));
    expect([reading.actionStart, reading.actionSource]).toEqual([250, "tpdb"]);
  });
});
