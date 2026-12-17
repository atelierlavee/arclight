// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { resetDatabase, signIn, testApp } from "../test/harness.js";
import {
  linkPerformer,
  makeItem,
  makeLibrary,
  makePerformer,
  ownerProfileId,
  setPerformerFavoriteFor,
} from "../test/fixtures.js";
import { db } from "../db/client.js";
import { profileSettings, watchLog } from "../db/schema.js";
import { drawMuse, REPEAT_WEEKS, type MuseCandidate } from "../library/muse.js";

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
const send = (method: "POST" | "PUT" | "PATCH", url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { cookie }, payload: payload as object });

/** This week as the browser would send it: its UTC Monday, for a test. */
function thisWeek(now = new Date()) {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
  return { start: start.toISOString(), week: start.toISOString().slice(0, 10) };
}
const weekQuery = () => {
  const { start, week } = thisWeek();
  return `start=${encodeURIComponent(start)}&week=${week}`;
};

/** A favourited performer with one video. */
async function favourite(name: string, opts: { hidden?: boolean } = {}) {
  const performerId = await makePerformer(name);
  const itemId = await makeItem(libraryId, { title: `${name} scene`, hiddenAt: opts.hidden ? new Date() : undefined });
  await linkPerformer(itemId, performerId);
  await setPerformerFavoriteFor(performerId, true);
  return { performerId, itemId };
}

describe("drawMuse", () => {
  const c = (id: number, recentSeconds = 0, favorite = false): MuseCandidate => ({
    id,
    name: `P${id}`,
    recentSeconds,
    favorite,
  });

  it("is stable for the same seed", () => {
    const pool = [c(1), c(2), c(3), c(4)];
    expect(drawMuse(pool, [], [], "s")?.id).toBe(drawMuse(pool, [], [], "s")?.id);
  });

  it("skips anyone who was muse in the last weeks, while others are left", () => {
    const pool = [c(1), c(2)];
    const history = [{ week: "2026-01-05", performerId: 1 }];
    for (let i = 0; i < 20; i++) expect(drawMuse(pool, history, [], `seed${i}`)?.id).toBe(2);
  });

  it("lets a recent muse back when nobody else is eligible", () => {
    const history = Array.from({ length: REPEAT_WEEKS }, (_, i) => ({ week: `w${i}`, performerId: 1 }));
    expect(drawMuse([c(1)], history, [], "s")?.id).toBe(1);
  });

  it("favours whoever was watched least lately", () => {
    const pool = [c(1, 0), c(2, 50 * 3600)];
    let first = 0;
    for (let i = 0; i < 200; i++) if (drawMuse(pool, [], [], `seed${i}`)?.id === 1) first++;
    expect(first).toBeGreaterThan(170);
  });

  it("returns null with nobody to draw", () => {
    expect(drawMuse([], [], [], "s")).toBeNull();
  });
});

describe("GET /api/muse", () => {
  it("is null with no favourites or follows", async () => {
    await makePerformer("Nobody");
    expect((await get(`/api/muse?${weekQuery()}`)).json()).toEqual({ muse: null });
  });

  it("draws a favourite with a visible video, and holds it all week", async () => {
    const { performerId, itemId } = await favourite("Alex");
    const first = (await get(`/api/muse?${weekQuery()}`)).json().muse;
    expect(first.performer).toMatchObject({ id: performerId, name: "Alex" });
    expect(first.best.map((i: { id: number }) => i.id)).toEqual([itemId]);
    expect(first.line).toEqual(expect.any(String));
    expect(first.missing).toMatchObject({ linked: false });
    const again = (await get(`/api/muse?${weekQuery()}`)).json().muse;
    expect(again.performer.id).toBe(performerId);
  });

  it("never draws someone whose only videos are in the vault", async () => {
    await favourite("Hidden", { hidden: true });
    expect((await get(`/api/muse?${weekQuery()}`)).json()).toEqual({ muse: null });
  });

  it("keeps vaulted videos out of the muse's best", async () => {
    const { performerId, itemId } = await favourite("Sam");
    const secret = await makeItem(libraryId, { title: "Secret", hiddenAt: new Date() });
    await linkPerformer(secret, performerId);
    const muse = (await get(`/api/muse?${weekQuery()}`)).json().muse;
    expect(muse.best.map((i: { id: number }) => i.id)).toEqual([itemId]);
  });

  it("refuses a week that isn't this one", async () => {
    expect((await get("/api/muse?start=2020-01-06T00:00:00.000Z&week=2020-01-06")).statusCode).toBe(400);
  });
});

describe("reroll and pick", () => {
  it("reroll draws someone else", async () => {
    await favourite("One");
    await favourite("Two");
    const first = (await get(`/api/muse?${weekQuery()}`)).json().muse.performer.id;
    const rerolled = (await send("POST", "/api/muse/reroll", thisWeek())).json().muse.performer.id;
    expect(rerolled).not.toBe(first);
    expect((await get("/api/muse/current")).json().performerId).toBe(rerolled);
  });

  it("pick sets the muse by hand, only from candidates", async () => {
    await favourite("One");
    const { performerId } = await favourite("Two");
    const stranger = await makePerformer("Stranger");
    const pickRes = await send("POST", "/api/muse/pick", { performerId, ...thisWeek() });
    const picked = pickRes.json().muse;
    expect(picked).toMatchObject({ pickedBy: "hand", performer: { id: performerId } });
    expect((await send("POST", "/api/muse/pick", { performerId: stranger, ...thisWeek() })).statusCode).toBe(404);
    expect((await send("POST", "/api/muse/pick", { performerId: "x", ...thisWeek() })).statusCode).toBe(400);
  });

  it("lists past muses in the hall of fame, this week marked", async () => {
    const { performerId } = await favourite("Old");
    await favourite("New");
    const pid = await ownerProfileId();
    const { start, week } = thisWeek();
    await db.insert(profileSettings).values({
      profileId: pid,
      key: "muse",
      value: { week, start, performerId, pickedBy: "auto", rerolls: 0, history: [{ week: "2025-01-06", performerId }, { week, performerId }] },
    });
    const { muses } = (await get("/api/muse/history")).json();
    expect(muses.map((m: { week: string; current: boolean }) => [m.week, m.current])).toEqual([
      [week, true],
      ["2025-01-06", false],
    ]);
  });
});

describe("the hero's muse source", () => {
  it("leads with the muse's videos and says who it is", async () => {
    const { performerId, itemId } = await favourite("Rae");
    await makeItem(libraryId, { title: "Someone else" });
    expect((await send("PATCH", "/api/settings", { hero: { source: "muse" } })).statusCode).toBe(200);
    const body = (await get(`/api/hero-items?${weekQuery()}`)).json();
    expect(body.items.map((i: { id: number }) => i.id)).toEqual([itemId]);
    expect(body.muse).toMatchObject({ performerId, name: "Rae" });
  });

  it("falls back to the newest videos with no muse", async () => {
    await makeItem(libraryId, { title: "Newest" });
    await send("PATCH", "/api/settings", { hero: { source: "muse" } });
    const body = (await get("/api/hero-items")).json();
    expect(body.items.map((i: { title: string }) => i.title)).toEqual(["Newest"]);
    expect(body.muse).toBeUndefined();
  });

  it("weighs who was watched least lately", async () => {
    const busy = await favourite("Busy");
    const quiet = await favourite("Quiet");
    const pid = await ownerProfileId();
    await db.insert(watchLog).values({ profileId: pid, mediaItemId: busy.itemId, hour: new Date(), seconds: 200 * 3600 });
    const muse = (await get(`/api/muse?${weekQuery()}`)).json().muse;
    expect(muse.performer.id).toBe(quiet.performerId);
  });
});
