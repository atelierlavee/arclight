// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { resetDatabase, sessionCookie, signIn, signInOtherProfile, testAccount, testApp } from "../test/harness.js";
import { linkPerformer, makeItem, makeLibrary, makePerformer, makeStudio, ownerProfileId } from "../test/fixtures.js";
import { db } from "../db/client.js";
import { fireMarks, playbackStates, profileSinEvents, watchLog } from "../db/schema.js";
import { syncDecoyProfile } from "../auth/decoy.js";
import { levelFor, questAwards, rankIndexFor, seasonFor } from "../library/sin.js";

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

const get = (url: string, as = cookie) => app.inject({ method: "GET", url, headers: { cookie: as } });
const post = (url: string, payload?: unknown, as = cookie) =>
  app.inject({ method: "POST", url, headers: { cookie: as }, payload: payload as object });

/** An hour bucket today (UTC), so it always lands in the current season. */
function todayAt(hour: number): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hour));
}

async function watched(mediaItemId: number, seconds: number, hour = todayAt(1)) {
  await db.insert(watchLog).values({ profileId: await ownerProfileId(), mediaItemId, hour, seconds });
}

/** Sin earned outside the rules, to put a profile at a given total. */
async function grant(points: number, at = new Date()) {
  await db.insert(profileSinEvents).values({ profileId: await ownerProfileId(), kind: "test", ref: String(points), points, at });
}

describe("rules", () => {
  it("maps sin to ranks and levels", () => {
    expect(rankIndexFor(0)).toBe(0);
    expect(rankIndexFor(499)).toBe(0);
    expect(rankIndexFor(500)).toBe(1);
    expect(rankIndexFor(60_000)).toBe(7);
    expect(levelFor(0)).toBe(1);
    expect(levelFor(299)).toBe(1);
    expect(levelFor(300)).toBe(2);
    expect(levelFor(999_999)).toBe(30);
  });

  it("puts a season on each calendar quarter", () => {
    const season = seasonFor(new Date("2026-12-17T12:00:00Z"));
    expect(season).toMatchObject({ key: "2026-Q4", number: 1, name: "Velvet" });
    expect(seasonFor(new Date("2027-01-01T00:00:00Z"))).toMatchObject({ key: "2027-Q1", number: 2, name: "Afterhours" });
  });

  it("pays a quest week once, whether credited live or as cleared", () => {
    const live = questAwards({ week: "2026-12-14", picks: ["a", "b", "c"], completed: { a: "2026-12-15T10:00:00Z" }, cleared: [] });
    const cleared = questAwards({ week: "2026-12-21", picks: [], completed: {}, cleared: ["2026-12-14"] });
    expect(live.map((a) => a.ref)).toEqual(["2026-12-14:0"]);
    expect(cleared.map((a) => `${a.kind}:${a.ref}`)).toEqual([
      "quest:2026-12-14:0",
      "quest:2026-12-14:1",
      "quest:2026-12-14:2",
      "quest-week:2026-12-14",
    ]);
  });
});

describe("GET /api/progress", () => {
  it("starts a new profile at Curious, with the one-time reveal", async () => {
    const res = await get("/api/progress");
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toMatchObject({ hidden: false, sin: 0, rank: { name: "Curious", next: { name: "Tempted", min: 500 } } });
    expect(body.season.level).toBe(1);
    expect(body.announcements.reveal).toEqual({ rank: "Curious" });
    expect(body.challenges.map((c: { id: string }) => c.id)).toEqual([
      "fresh-arrivals",
      "one-obsession",
      "encore",
      "decades",
      "fire-starter",
    ]);

    await post("/api/progress/ack");
    expect((await get("/api/progress")).json().announcements).toEqual({ reveal: null, rankUp: null, levelUp: null, unlocks: [] });
  });

  it("pays a minute a minute, capped at two hours a day", async () => {
    const studio = await makeStudio("Studio A");
    const item = await makeItem(libraryId, { studioId: studio });
    // Two and a half hours: over the daily cap, short of the three-hour challenge.
    await watched(item, 150 * 60, todayAt(1));
    // A second item on another day, with no studio: 30 minutes, nothing else.
    const other = await makeItem(libraryId);
    await watched(other, 30 * 60, new Date(todayAt(1).getTime() - 400 * 24 * 60 * 60 * 1000));
    const body = (await get("/api/progress")).json();
    // 120 + 30 watching, +30 for the first video at a new studio.
    expect(body.sin).toBe(180);
  });

  it("pays finishing and discovering a performer", async () => {
    const item = await makeItem(libraryId);
    await linkPerformer(item, await makePerformer("Jane Doe"));
    await watched(item, 60);
    await db.insert(playbackStates).values({ profileId: await ownerProfileId(), mediaItemId: item, completedAt: new Date(), playCount: 1 });
    // 1 minute + 20 finish + 30 new performer.
    expect((await get("/api/progress")).json().sin).toBe(51);
  });

  it("caps fire marks at 40 a day", async () => {
    const item = await makeItem(libraryId);
    const profileId = await ownerProfileId();
    await db.insert(fireMarks).values(Array.from({ length: 30 }, (_, i) => ({ profileId, mediaItemId: item, positionSeconds: i })));
    expect((await get("/api/progress")).json().sin).toBe(40);
  });

  it("is the same however often it's asked", async () => {
    const item = await makeItem(libraryId);
    await watched(item, 45 * 60);
    const first = (await get("/api/progress")).json().sin;
    const second = (await get("/api/progress")).json().sin;
    expect(first).toBe(45);
    expect(second).toBe(first);
  });

  it("announces a rank-up once it is past the acknowledged rank", async () => {
    await get("/api/progress");
    await post("/api/progress/ack");
    await grant(1_600);
    const body = (await get("/api/progress")).json();
    expect(body.rank.name).toBe("Hooked");
    expect(body.announcements.rankUp).toEqual({ rank: "Hooked" });
    expect(body.announcements.levelUp).toEqual({ level: 6 });
    expect(body.announcements.unlocks).toEqual(["finish-oxblood", "ring-ember"]);
  });

  it("never lowers a rank", async () => {
    await grant(600);
    expect((await get("/api/progress")).json().rank.name).toBe("Tempted");
    await db.delete(profileSinEvents);
    expect((await get("/api/progress")).json().rank.name).toBe("Tempted");
  });

  it("counts trophies by their tier", async () => {
    await post("/api/achievements/unlock", { ids: ["gold-one", "plain"], tiers: { "gold-one": 3 } });
    // Gold 600 + an untiered trophy as bronze 150.
    expect((await get("/api/progress")).json().sin).toBe(750);
  });

  it("keeps each profile's sin to itself", async () => {
    const item = await makeItem(libraryId);
    await watched(item, 10 * 60);
    const guest = await signInOtherProfile();
    expect((await get("/api/progress", guest.cookie)).json().sin).toBe(0);
  });

  it("shows a decoy session nothing", async () => {
    const { userId } = await testAccount();
    const decoy = await sessionCookie(userId, await syncDecoyProfile(userId));
    expect((await get("/api/progress", decoy)).json()).toEqual({ hidden: true });
    expect((await post("/api/progress/ack", undefined, decoy)).statusCode).toBe(404);
  });
});

describe("season trials", () => {
  const trial = async (id: string) =>
    ((await get("/api/progress")).json().challenges as { id: string; progress: number }[]).find((c) => c.id === id)
      ?.progress;
  const longAgo = () => new Date(Date.now() - 400 * 24 * 60 * 60 * 1000);

  it("counts fresh arrivals only among videos added this season", async () => {
    const fresh = await makeItem(libraryId);
    const old = await makeItem(libraryId, { createdAt: longAgo() });
    await watched(fresh, 10 * 60);
    await watched(old, 10 * 60);
    expect(await trial("fresh-arrivals")).toBe(1);
  });

  it("counts one obsession as the most finishes with a single performer", async () => {
    const profileId = await ownerProfileId();
    const jane = await makePerformer("Jane Doe");
    const other = await makePerformer("Someone Else");
    for (const performer of [jane, jane, jane, other]) {
      const item = await makeItem(libraryId);
      await linkPerformer(item, performer);
      await db.insert(playbackStates).values({ profileId, mediaItemId: item, completedAt: new Date(), playCount: 1 });
    }
    expect(await trial("one-obsession")).toBe(3);
  });

  it("counts an encore only for a video watched before the season", async () => {
    const again = await makeItem(libraryId);
    const firstTime = await makeItem(libraryId);
    await watched(again, 10 * 60, longAgo());
    await watched(again, 10 * 60);
    await watched(firstTime, 10 * 60);
    expect(await trial("encore")).toBe(1);
  });
});

describe("POST /api/progress/finish", () => {
  it("refuses a finish that isn't unlocked, and accepts one that is", async () => {
    expect((await post("/api/progress/finish", { finish: "finish-oxblood" })).statusCode).toBe(409);
    await grant(700); // level 3 this season
    await get("/api/progress");
    expect((await post("/api/progress/finish", { finish: "finish-oxblood" })).statusCode).toBe(200);
    expect((await get("/api/progress")).json().finish).toBe("finish-oxblood");
    expect((await post("/api/progress/finish", { finish: null })).statusCode).toBe(200);
    expect((await post("/api/progress/finish", { finish: 5 })).statusCode).toBe(400);
  });
});

describe("stopping on time", () => {
  it("pays once a day, and each profile its own", async () => {
    const before = (await get("/api/progress")).json().sin;
    expect((await post("/api/progress/stopped-on-time")).json()).toEqual({ points: 50 });
    expect((await post("/api/progress/stopped-on-time")).json()).toEqual({ points: 0 });
    expect((await get("/api/progress")).json().sin).toBe(before + 50);
    const { cookie: other } = await signInOtherProfile();
    expect((await post("/api/progress/stopped-on-time", undefined, other)).json()).toEqual({ points: 50 });
  });
});
