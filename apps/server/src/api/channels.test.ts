// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { resetDatabase, signIn, signInOtherProfile, testApp } from "../test/harness.js";
import { linkPerformer, linkTag, makeItem, makeLibrary, makePerformer, makeStudio, makeTag, ownerProfileId } from "../test/fixtures.js";
import { db } from "../db/client.js";
import { categories, performers, playbackStates, profilePerformerState, profileStudioState, studios, tagParents } from "../db/schema.js";
import { eq } from "drizzle-orm";
import { EPOCH_MS, onAirAt, scheduleFrom, seededShuffle } from "./channels.js";

let app: FastifyInstance;
let cookie: string;
let libraryId: number;

const get = async (url: string, as = cookie) => app.inject({ method: "GET", url, headers: { cookie: as } });
const dial = async (as = cookie) => (await get("/api/channels", as)).json().channels as { key: string; label: string; count: number; now: { id: number } }[];

beforeAll(async () => {
  app = await testApp();
});
beforeEach(async () => {
  await resetDatabase();
  cookie = await signIn();
  ({ libraryId } = await makeLibrary());
});

describe("the clock", () => {
  it("walks the lineup from the epoch, and loops", () => {
    expect(onAirAt([100, 50], EPOCH_MS)).toEqual({ index: 0, offsetSeconds: 0 });
    expect(onAirAt([100, 50], EPOCH_MS + 99_000)).toEqual({ index: 0, offsetSeconds: 99 });
    expect(onAirAt([100, 50], EPOCH_MS + 120_000)).toEqual({ index: 1, offsetSeconds: 20 });
    expect(onAirAt([100, 50], EPOCH_MS + 150_000)).toEqual({ index: 0, offsetSeconds: 0 });
    expect(onAirAt([], EPOCH_MS)).toBeNull();
  });

  it("lays out the hours ahead from part-way through the current video", () => {
    const now = EPOCH_MS + 30_000;
    expect(scheduleFrom([100, 50], now, 200, 10)).toEqual([
      { index: 0, startsAtMs: EPOCH_MS },
      { index: 1, startsAtMs: EPOCH_MS + 100_000 },
      { index: 0, startsAtMs: EPOCH_MS + 150_000 },
    ]);
    // Capped, and empty for an empty lineup.
    expect(scheduleFrom([10], now, 10_000, 4)).toHaveLength(4);
    expect(scheduleFrom([], now, 100, 4)).toEqual([]);
  });

  it("shuffles the same way for the same key", () => {
    const ids = Array.from({ length: 20 }, (_, i) => i);
    expect(seededShuffle(ids, "favourites")).toEqual(seededShuffle(ids, "favourites"));
    expect(seededShuffle(ids, "favourites")).not.toEqual(seededShuffle(ids, "unwatched"));
    expect([...seededShuffle(ids, "x")].sort((a, b) => a - b)).toEqual(ids);
  });
});

describe("the dial", () => {
  it("lists only channels with something on, numbered in order", async () => {
    await db.insert(categories).values([
      { slug: "test-glow", label: "Glow", position: 0 },
      { slug: "test-empty", label: "Empty", position: 1 },
    ]);
    await makeItem(libraryId, { title: "On air", kind: "test-glow", durationSeconds: 600 });
    // No length: can't be scheduled.
    await makeItem(libraryId, { title: "No length", kind: "test-glow" });

    const channels = await dial();
    expect(channels.map((c) => c.key)).toEqual(["unwatched", "category-test-glow"]);
    expect(channels.map((c) => (c as unknown as { number: number }).number)).toEqual([1, 2]);
    expect(channels[1]).toMatchObject({ label: "Glow", count: 1 });
  });

  it("gives followed performers and studios (with their sites) a channel each", async () => {
    const profile = await ownerProfileId();
    const performer = await makePerformer("Followed Performer");
    const network = await makeStudio("Network");
    const [site] = await db.insert(studios).values({ name: "Site", parentId: network }).returning();
    const a = await makeItem(libraryId, { durationSeconds: 300, studioId: site.id });
    await linkPerformer(a, performer);
    await db.insert(profilePerformerState).values({ profileId: profile, performerId: performer, followedAt: new Date() });
    await db.insert(profileStudioState).values({ profileId: profile, studioId: network, followedAt: new Date() });

    const keys = (await dial()).map((c) => c.key);
    expect(keys).toContain(`performer-${performer}`);
    expect(keys).toContain(`studio-${network}`);
  });

  it("leaves watched videos off Unwatched", async () => {
    const profile = await ownerProfileId();
    const watched = await makeItem(libraryId, { durationSeconds: 300, isFavorite: true, rating: 5 });
    await db.insert(playbackStates).values({ profileId: profile, mediaItemId: watched, completedAt: new Date() });

    const channels = await dial();
    expect(channels.map((c) => c.key)).toEqual(["favourites"]);
    expect(channels[0].count).toBe(1);
    const body = await get("/api/channels/favourites/lineup");
    expect(body.statusCode).toBe(200);
  });
  it("plays every video rated 4 stars or more on Favourites, and tunes the old Top rated there", async () => {
    const profile = await ownerProfileId();
    const hearted = await makeItem(libraryId, { title: "Hearted", durationSeconds: 300, isFavorite: true, rating: 5 });
    const four = await makeItem(libraryId, { title: "Four", durationSeconds: 300, rating: 4 });
    const three = await makeItem(libraryId, { title: "Three", durationSeconds: 300, rating: 3 });
    // Watched, so Unwatched is off the dial and Favourites stands alone.
    await db.insert(playbackStates).values(
      [hearted, four, three].map((mediaItemId) => ({ profileId: profile, mediaItemId, completedAt: new Date() })),
    );

    const channels = await dial();
    expect(channels.map((c) => c.key)).toEqual(["favourites"]);
    expect(channels[0].count).toBe(2);

    const lineup = (await get("/api/channels/favourites/lineup")).json();
    expect(lineup.items.map((item: { title: string }) => item.title).sort()).toEqual(["Four", "Hearted"]);
    const old = await get("/api/channels/top-rated/lineup");
    expect(old.statusCode).toBe(200);
    expect(old.json().key).toBe("favourites");
  });
});

describe("a lineup", () => {
  it("returns every video in order with where the clock is", async () => {
    const performer = await makePerformer("Somebody");
    for (let i = 0; i < 4; i++) {
      const id = await makeItem(libraryId, { title: `Video ${i}`, durationSeconds: 600 + i });
      if (i === 0) await linkPerformer(id, performer);
    }
    const body = (await get("/api/channels/unwatched/lineup")).json();
    expect(body.items).toHaveLength(4);
    expect(body.index).toBeGreaterThanOrEqual(0);
    expect(body.offsetSeconds).toBeLessThan(body.items[body.index].durationSeconds);
    expect(body.items.find((item: { title: string }) => item.title === "Video 0").performers).toEqual(["Somebody"]);
    // The dial and the lineup agree on what's on.
    expect((await dial())[0].now.id).toBe(body.items[body.index].id);
  });

  it("gives each dial channel its next few hours, starting with what's on", async () => {
    for (let i = 0; i < 3; i++) await makeItem(libraryId, { title: `Prog ${i}`, durationSeconds: 1800 });
    const [channel] = (await get("/api/channels")).json().channels;
    expect(channel.schedule.length).toBeGreaterThanOrEqual(6);
    expect(channel.schedule[0].id).toBe(channel.now.id);
    const starts = channel.schedule.map((slot: { startsAt: string }) => Date.parse(slot.startsAt));
    expect(starts[0]).toBeLessThanOrEqual(Date.now());
    expect(starts[1] - starts[0]).toBe(channel.schedule[0].durationSeconds * 1000);
  });

  it("tunes to any performer, studio or tag, followed or not", async () => {
    const performer = await makePerformer("Anyone");
    const studio = await makeStudio("Any Studio");
    const parent = await makeTag("outdoors");
    const child = await makeTag("beach");
    await db.insert(tagParents).values({ tagId: child, parentId: parent });
    const id = await makeItem(libraryId, { title: "On the beach", durationSeconds: 600, studioId: studio });
    await linkPerformer(id, performer);
    await linkTag(id, child);

    for (const key of [`performer-${performer}`, `studio-${studio}`, `tag-${parent}`]) {
      const res = await get(`/api/channels/${key}/lineup`);
      expect(res.statusCode, key).toBe(200);
      expect(res.json()).toMatchObject({ key, onDial: false, items: [{ title: "On the beach" }] });
    }
    // Off the dial all the same.
    expect((await dial()).map((c) => c.key)).toEqual(["unwatched"]);
    expect((await get("/api/channels/unwatched/lineup")).json().onDial).toBe(true);

    await db.update(performers).set({ archivedAt: new Date() }).where(eq(performers.id, performer));
    expect((await get(`/api/channels/performer-${performer}/lineup`)).statusCode).toBe(404);
  });

  it("is 404 for unknown or empty channels", async () => {
    const performer = await makePerformer("Not followed");
    await makeItem(libraryId, { durationSeconds: 600 });
    expect((await get("/api/channels/nope/lineup")).statusCode).toBe(404);
    expect((await get(`/api/channels/performer-${performer}/lineup`)).statusCode).toBe(404);
    expect((await get("/api/channels/favourites/lineup")).statusCode).toBe(404);
    expect((await get("/api/channels/tag-99999/lineup")).statusCode).toBe(404);
    expect((await get("/api/channels/performer-abc/lineup")).statusCode).toBe(404);
  });

  it("is per profile", async () => {
    await makeItem(libraryId, { durationSeconds: 600, isFavorite: true });
    const guest = await signInOtherProfile();
    expect((await dial(guest.cookie)).map((c) => c.key)).toEqual(["unwatched"]);
    expect((await get("/api/channels/favourites/lineup", guest.cookie)).statusCode).toBe(404);
  });
});
