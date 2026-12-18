// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { db } from "../db/client.js";
import { playbackStates, watchLog } from "../db/schema.js";
import { resetDatabase, signIn, testApp } from "../test/harness.js";
import { linkPerformer, makeItem, makeLibrary, makePerformer, ownerProfileId } from "../test/fixtures.js";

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

const get = (url: string) => app.inject({ method: "GET", url, headers: { cookie } });

describe("performer history", () => {
  it("sums this profile's watching of their visible videos", async () => {
    const profileId = await ownerProfileId();
    const alice = await makePerformer("Alice");
    const short = await makeItem(libraryId, { title: "Short" });
    const long = await makeItem(libraryId, { title: "Long" });
    const hidden = await makeItem(libraryId, { title: "Hidden", missingSince: new Date() });
    const other = await makeItem(libraryId, { title: "Not hers" });
    for (const id of [short, long, hidden]) await linkPerformer(id, alice);

    await db.insert(watchLog).values([
      { profileId, mediaItemId: short, hour: new Date("2025-01-01T10:00:00Z"), seconds: 300 },
      { profileId, mediaItemId: long, hour: new Date("2025-03-01T10:00:00Z"), seconds: 1200 },
      { profileId, mediaItemId: hidden, hour: new Date("2024-01-01T10:00:00Z"), seconds: 9999 },
      { profileId, mediaItemId: other, hour: new Date("2026-01-01T10:00:00Z"), seconds: 9999 },
    ]);
    await db.insert(playbackStates).values([
      { profileId, mediaItemId: long, playCount: 3 },
      { profileId, mediaItemId: short, playCount: 1 },
      { profileId, mediaItemId: other, playCount: 7 },
    ]);

    const res = await get(`/api/performers/${alice}/history`);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(new Date(body.firstWatchedAt).toISOString()).toBe("2025-01-01T10:00:00.000Z");
    expect(new Date(body.lastWatchedAt).toISOString()).toBe("2025-03-01T10:00:00.000Z");
    expect(body.seconds).toBe(1500);
    expect(body.videosWatched).toBe(2);
    expect(body.plays).toBe(4);
    expect(body.mostWatched).toMatchObject({ id: long, title: "Long", seconds: 1200 });
  });

  it("is empty for a performer never watched, and 404 for an unknown one", async () => {
    const bea = await makePerformer("Bea");
    expect((await get(`/api/performers/${bea}/history`)).json()).toMatchObject({
      firstWatchedAt: null,
      seconds: 0,
      plays: 0,
      mostWatched: null,
    });
    expect((await get("/api/performers/999999/history")).statusCode).toBe(404);
  });
});
