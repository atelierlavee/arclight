// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { resetDatabase, signIn, signInOtherProfile, testApp } from "../test/harness.js";
import { linkPerformer, linkTag, makeItem, makeLibrary, makePerformer, makePhoto, makeStudio, makeTag, ownerProfileId } from "../test/fixtures.js";
import { db } from "../db/client.js";
import { fireMarks, mediaItemMarkers, mediaItems, playbackStates } from "../db/schema.js";
import { eq } from "drizzle-orm";
import { fitMoment, interleave, parseExclude, unseenStart } from "./moments.js";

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

type MomentJson = {
  itemId: number;
  startSeconds: number;
  endSeconds: number;
  source: string;
  label: string | null;
  studio: { id: number; name: string } | null;
  performers: { id: number; name: string }[];
  tagIds: number[];
};

const moments = async (query = "", as = cookie) =>
  (await app.inject({ method: "GET", url: `/api/moments${query}`, headers: { cookie: as } })).json().moments as MomentJson[];

describe("interleave", () => {
  it("takes from the pools in the pattern's order, skipping empty ones", () => {
    const out = interleave({ yours: [1, 2, 3], marker: [10], unseen: [20, 21], unfinished: [] }, 10);
    // yours, marker, unseen, yours, (unfinished empty), (marker dry), yours, unseen
    expect(out).toEqual([1, 10, 20, 2, 3, 21]);
  });

  it("stops at the cap", () => {
    expect(interleave({ yours: [1, 2, 3], marker: [4, 5], unseen: [6], unfinished: [7] }, 3)).toHaveLength(3);
  });

  it("is empty when every pool is", () => {
    expect(interleave({ yours: [], marker: [], unseen: [], unfinished: [] })).toEqual([]);
  });
});

describe("fitMoment", () => {
  it("keeps a moment between 10 and 45 seconds, inside the video", () => {
    expect(fitMoment(100, null, 1000)).toEqual([100, 130]);
    expect(fitMoment(100, 400, 1000)).toEqual([100, 145]);
    expect(fitMoment(100, 103, 1000)).toEqual([100, 110]);
    // Too near the end: moved back so it still runs ten seconds.
    expect(fitMoment(995, null, 1000)).toEqual([990, 1000]);
  });

  it("drops into the middle third of an unseen video", () => {
    expect(unseenStart(900, 0)).toBe(297);
    expect(unseenStart(900, 1)).toBe(594);
  });
});

describe("parseExclude", () => {
  it("keeps sensible ids only", () => {
    expect(parseExclude("1,2,x,-3,2,99999999999")).toEqual([1, 2]);
    expect(parseExclude(undefined)).toEqual([]);
    expect(parseExclude("")).toEqual([]);
  });
});

describe("GET /api/moments", () => {
  it("mixes your best bits, chapters, unseen and unfinished videos, one per video", async () => {
    const profileId = await ownerProfileId();
    const hot = await makeItem(libraryId, { title: "Hot", durationSeconds: 1000 });
    await db.insert(fireMarks).values([400, 410].map((positionSeconds) => ({ profileId, mediaItemId: hot, positionSeconds })));
    const chaptered = await makeItem(libraryId, { title: "Chaptered", durationSeconds: 1000 });
    await db.insert(playbackStates).values({ profileId, mediaItemId: chaptered, positionSeconds: 900, completedAt: new Date() });
    await db.insert(mediaItemMarkers).values({ mediaItemId: chaptered, title: "Cowgirl", startSeconds: 300, endSeconds: 360 });
    const fresh = await makeItem(libraryId, { title: "Fresh", durationSeconds: 600 });
    const left = await makeItem(libraryId, { title: "Left", durationSeconds: 1200 });
    await db.insert(playbackStates).values({ profileId, mediaItemId: left, positionSeconds: 90 });

    const feed = await moments();
    const bySource = Object.fromEntries(feed.map((m) => [m.source, m]));
    expect(feed).toHaveLength(4);
    expect(new Set(feed.map((m) => m.itemId)).size).toBe(4);
    expect(bySource.fire).toMatchObject({ itemId: hot, label: "Marked hot 2 times" });
    expect(bySource.marker).toMatchObject({ itemId: chaptered, label: "Cowgirl", startSeconds: 300, endSeconds: 345 });
    expect(bySource.unseen).toMatchObject({ itemId: fresh, label: "Never watched" });
    expect(bySource.unseen.startSeconds).toBeGreaterThanOrEqual(198);
    expect(bySource.unseen.startSeconds).toBeLessThanOrEqual(396);
    // Past where it was left, from halfway in.
    expect(bySource.unfinished).toMatchObject({ itemId: left, label: "You left at 1:30", startSeconds: 600, endSeconds: 630 });
  });

  it("says who and what is in each moment, for the feed's re-ranking", async () => {
    const id = await makeItem(libraryId, { title: "Cast", durationSeconds: 600 });
    const performer = await makePerformer("Riley");
    const tag = await makeTag("POV");
    const studio = await makeStudio("Studio X");
    await linkPerformer(id, performer);
    await linkTag(id, tag);
    await db.update(mediaItems).set({ studioId: studio }).where(eq(mediaItems.id, id));

    const [moment] = await moments();
    expect(moment).toMatchObject({
      itemId: id,
      performers: [{ id: performer, name: "Riley" }],
      tagIds: [tag],
      studio: { id: studio, name: "Studio X" },
    });
  });

  it("leaves out what the client has already shown, and starts round again once it's all been shown", async () => {
    const a = await makeItem(libraryId, { title: "A", durationSeconds: 600 });
    const b = await makeItem(libraryId, { title: "B", durationSeconds: 600 });
    expect((await moments(`?exclude=${a}`)).map((m) => m.itemId)).toEqual([b]);
    expect((await moments(`?exclude=${a},${b}`)).map((m) => m.itemId).sort()).toEqual([a, b].sort());
  });

  it("never shows photos, hidden videos or the inbox", async () => {
    await makePhoto(libraryId);
    await makeItem(libraryId, { title: "Inbox", durationSeconds: 600, triagedAt: null });
    await makeItem(libraryId, { title: "Gone", durationSeconds: 600, missingSince: new Date() });
    await makeItem(libraryId, { title: "No length", durationSeconds: null });
    expect(await moments()).toEqual([]);
  });

  it("draws each profile's own best bits", async () => {
    const id = await makeItem(libraryId, { title: "Hot", durationSeconds: 1000 });
    await db.insert(fireMarks).values({ profileId: await ownerProfileId(), mediaItemId: id, positionSeconds: 500 });
    const guest = await signInOtherProfile();
    const [theirs] = await moments("", guest.cookie);
    // The guest has no marks on it: to them it's a video they've never opened.
    expect(theirs).toMatchObject({ itemId: id, source: "unseen" });
  });
});
