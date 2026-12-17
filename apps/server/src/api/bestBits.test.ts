// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { resetDatabase, signIn, signInOtherProfile, testApp } from "../test/harness.js";
import { makeItem, makeLibrary, ownerProfileId } from "../test/fixtures.js";
import { db } from "../db/client.js";
import { fireMarks, mediaItemMarkers, playbackHeatmap, profileChapterFavorites } from "../db/schema.js";
import { fireWindow, replayedWindow } from "./bestBits.js";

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
});

const bestBits = async (as = cookie) =>
  (await app.inject({ method: "GET", url: "/api/best-bits", headers: { cookie: as } })).json().clips;

async function heat(itemId: number, buckets: Record<number, number>) {
  const profileId = await ownerProfileId();
  await db.insert(playbackHeatmap).values(
    Object.entries(buckets).map(([bucket, count]) => ({ profileId, mediaItemId: itemId, bucket: Number(bucket), count })),
  );
}

describe("replayedWindow", () => {
  it("finds the most replayed stretch", () => {
    const buckets = new Array(50).fill(0);
    buckets[30] = 5;
    buckets[31] = 4;
    // 1000 s in 50 buckets: 20 s each, so bucket 30 starts at 600 s.
    expect(replayedWindow(buckets, 1000, 40)).toEqual([600, 640]);
  });

  it("finds nothing when nothing was replayed", () => {
    expect(replayedWindow(new Array(50).fill(1), 1000)).toBeNull();
  });
});

describe("fireWindow", () => {
  it("picks where the marks crowd closest, with a lead-in", () => {
    expect(fireWindow([10, 400, 410, 420, 900], 1000)).toEqual([392, 437]);
  });
  it("finds nothing with no marks", () => {
    expect(fireWindow([], 1000)).toBeNull();
  });
});

describe("GET /api/best-bits", () => {
  it("plays where fire marks crowd, ahead of replayed stretches", async () => {
    const id = await makeItem(libraryId, { title: "Hot One", durationSeconds: 1000 });
    const profileId = await ownerProfileId();
    await db.insert(fireMarks).values([400, 410, 420].map((positionSeconds) => ({ profileId, mediaItemId: id, positionSeconds })));
    const clips = await bestBits();
    expect(clips).toHaveLength(1);
    expect(clips[0]).toMatchObject({ itemId: id, source: "fire", startSeconds: 392, endSeconds: 437, label: "Marked hot 3 times" });
  });

  it("plays favourite chapters to the next chapter's start", async () => {
    const id = await makeItem(libraryId, { title: "Main Event", durationSeconds: 2288 });
    await db.insert(mediaItemMarkers).values([
      { mediaItemId: id, title: "Blowjob", startSeconds: 519, endSeconds: null },
      { mediaItemId: id, title: "Missionary", startSeconds: 640, endSeconds: null },
    ]);
    await db.insert(profileChapterFavorites).values({ profileId: await ownerProfileId(), mediaItemId: id, startSeconds: 519, title: "Blowjob" });
    expect(await bestBits()).toEqual([
      {
        itemId: id,
        title: "Main Event",
        thumbnailFile: null,
        durationSeconds: 2288,
        startSeconds: 519,
        endSeconds: 640,
        source: "chapter",
        label: "Blowjob",
      },
    ]);
  });

  it("adds the most replayed part of loved videos without a favourite chapter", async () => {
    const loved = await makeItem(libraryId, { title: "Loved", durationSeconds: 1000, isFavorite: true });
    const rated = await makeItem(libraryId, { title: "Rated", durationSeconds: 1000, rating: 5 });
    const meh = await makeItem(libraryId, { title: "Meh", durationSeconds: 1000, rating: 2 });
    for (const id of [loved, rated, meh]) await heat(id, { 10: 6, 11: 6 });
    const clips = await bestBits();
    expect(clips.map((c: { itemId: number }) => c.itemId).sort()).toEqual([loved, rated].sort());
    expect(clips[0]).toMatchObject({ source: "replayed", startSeconds: 200 });
  });

  it("leaves out vault items and other profiles' favourites", async () => {
    const hidden = await makeItem(libraryId, { title: "Hidden", durationSeconds: 1000, isFavorite: true, hiddenAt: new Date() });
    await heat(hidden, { 10: 6 });
    expect(await bestBits()).toEqual([]);
    const loved = await makeItem(libraryId, { title: "Loved", durationSeconds: 1000, isFavorite: true });
    await heat(loved, { 10: 6 });
    const { cookie: guest } = await signInOtherProfile("guest");
    expect(await bestBits(guest)).toEqual([]);
  });
});
