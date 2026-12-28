// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { sql } from "drizzle-orm";
import { resetDatabase, sessionCookie, signIn, signInOtherProfile, testAccount, testApp } from "../test/harness.js";
import { linkPerformer, linkTag, makeItem, makeLibrary, makePerformer, makeTag, ownerProfileId, setItemStateFor } from "../test/fixtures.js";
import { db } from "../db/client.js";
import { fireMarks, mediaItemEmbeddings, oEvents, playbackStates, profiles, watchLog } from "../db/schema.js";
import { EMBED_MODEL } from "../ai/ollama.js";
import { forgetTaste, weightOf } from "./taste.js";

let app: FastifyInstance;
let cookie: string;
let libraryId: number;

beforeAll(async () => {
  app = await testApp();
});
beforeEach(async () => {
  await resetDatabase();
  forgetTaste();
  cookie = await signIn();
  ({ libraryId } = await makeLibrary());
});

const call = (method: "GET" | "POST" | "PUT" | "DELETE", url: string, body?: unknown, as = cookie) =>
  app.inject({ method, url, headers: { cookie: as }, ...(body !== undefined ? { payload: body as object } : {}) });
const picks = async (as = cookie) => (await call("GET", "/api/taste/picks?limit=24", undefined, as)).json();

/** A video starring `muse`, optionally rated by the owner. */
async function scene(title: string, muse: number | null, rating?: number, extra: Parameters<typeof makeItem>[1] = {}) {
  const id = await makeItem(libraryId, { title, durationSeconds: 1800, ...extra, ...(rating !== undefined ? { rating } : {}) });
  if (muse !== null) await linkPerformer(id, muse);
  return id;
}

describe("learning", () => {
  it("has nothing to say until there are a few videos you clearly like", async () => {
    const ava = await makePerformer("Ava");
    await scene("Liked 1", ava, 5);
    await scene("Liked 2", ava, 5);
    await scene("Unseen", ava);
    expect(await picks()).toEqual({ ready: false, items: [], mood: null });
  });

  it("puts the muse you keep rating highly first, and says so", async () => {
    const ava = await makePerformer("Ava");
    const bea = await makePerformer("Bea");
    for (const n of [1, 2, 3]) await scene(`Ava loved ${n}`, ava, 5);
    for (const n of [1, 2]) await scene(`Bea hated ${n}`, bea, 1);
    const beaNew = await scene("Bea new", bea);
    const other = await scene("Someone else", null);
    const avaNew = await scene("Ava new", ava);

    const body = await picks();
    expect(body.ready).toBe(true);
    const ids = body.items.map((i: { id: number }) => i.id);
    // Rated videos stay suggestable (only 1–2★ ones drop out), so look at the three new ones.
    const order = ids.filter((id: number) => [avaNew, beaNew, other].includes(id));
    expect(order[0]).toBe(avaNew);
    expect(order.at(-1)).toBe(beaNew);
    expect(body.items.find((i: { id: number }) => i.id === avaNew).reason).toEqual({ kind: "muse", name: "Ava" });
    // Hated ones are never suggested.
    expect(body.items.map((i: { title: string }) => i.title)).not.toContain("Bea hated 1");
  });

  it("learns from o's and fire marks as well as ratings", async () => {
    const profileId = await ownerProfileId();
    const cleo = await makePerformer("Cleo");
    const loved = [await scene("C1", cleo), await scene("C2", cleo), await scene("C3", cleo)];
    await db.insert(oEvents).values(loved.slice(0, 2).map((mediaItemId) => ({ profileId, mediaItemId })));
    await db.insert(fireMarks).values({ profileId, mediaItemId: loved[2], positionSeconds: 60 });
    const cleoNew = await scene("Cleo new", cleo);
    await scene("Plain", null);

    const body = await picks();
    expect(body.ready).toBe(true);
    expect(body.items[0].id).toBe(cleoNew);
  });

  it("weighs tags by how rare they are, and names the one that decided it", async () => {
    const outdoor = await makeTag("Outdoor");
    const common = await makeTag("HD");
    for (const n of [1, 2, 3]) {
      const id = await scene(`Outdoor ${n}`, null, 5);
      await linkTag(id, outdoor);
      await linkTag(id, common);
    }
    for (const n of [1, 2, 3, 4, 5, 6]) await linkTag(await scene(`Indoor ${n}`, null), common);
    const fresh = await scene("Outdoor new", null);
    await linkTag(fresh, outdoor);
    await linkTag(fresh, common);

    const body = await picks();
    expect(body.items[0].id).toBe(fresh);
    expect(body.items[0].reason).toEqual({ kind: "tag", name: "Outdoor" });
  });

  it("goes by meaning too, and names the liked video it is closest to", async () => {
    const along = (axis: number, lean = 0) =>
      JSON.stringify(Array.from({ length: 768 }, (_, i) => (i === axis ? 1 : i === 1 ? lean : 0)));
    const store = (mediaItemId: number, v: string) =>
      db.insert(mediaItemEmbeddings).values({ mediaItemId, model: EMBED_MODEL, sourceHash: "x", embedding: sql`${v}::vector` as unknown as number[] });
    const liked = [await scene("Rooftop at dusk", null, 5), await scene("Pool party", null, 5), await scene("Beach day", null, 5)];
    for (const id of liked) await store(id, along(0));
    const near = await scene("Near", null);
    const far = await scene("Far", null);
    await store(near, along(0, 0.1));
    await store(far, along(2));

    const body = await picks();
    const ids = body.items.map((i: { id: number }) => i.id);
    expect(ids.indexOf(near)).toBeLessThan(ids.indexOf(far));
    expect(body.items.find((i: { id: number }) => i.id === near).reason.kind).toBe("like");
  });

  it("fades old behaviour but never ratings, and counts bailing early against", () => {
    const base = { rating: null, os: 0, fires: 1, finished: false, plays: 0, replays: 0, seconds: 600, duration: 1800, dismissed: false };
    const now = Date.now();
    const fresh = weightOf({ ...base, last: new Date(now) }, now);
    const old = weightOf({ ...base, last: new Date(now - 240 * 86_400_000) }, now);
    expect(old).toBeLessThan(fresh);
    expect(old).toBeGreaterThan(0);
    expect(weightOf({ ...base, fires: 0, rating: 5, last: new Date(now - 900 * 86_400_000) }, now)).toBe(1);
    const bailed = weightOf({ ...base, fires: 0, seconds: 60, last: new Date(now - 2 * 86_400_000) }, now);
    expect(bailed).toBeLessThan(0);
  });
});

describe("what it suggests", () => {
  async function liking(muse: number) {
    for (const n of [1, 2, 3]) await scene(`Loved ${muse}-${n}`, muse, 5);
  }

  it("leaves out what you're part-way through, finished lately, or rated down", async () => {
    const profileId = await ownerProfileId();
    const ava = await makePerformer("Ava");
    await liking(ava);
    const halfway = await scene("Halfway", ava);
    const finished = await scene("Finished", ava);
    const rated = await scene("Rated down", ava, 2);
    const open = await scene("Open", ava);
    const inbox = await scene("Inbox", ava, undefined, { triagedAt: null });
    await db.insert(playbackStates).values([
      { profileId, mediaItemId: halfway, positionSeconds: 300 },
      { profileId, mediaItemId: finished, positionSeconds: 1800, completedAt: new Date(), playCount: 1 },
    ]);

    const ids = (await picks()).items.map((i: { id: number }) => i.id);
    expect(ids).toContain(open);
    for (const id of [halfway, finished, rated, inbox]) expect(ids).not.toContain(id);
  });

  it("drops a video on 'Not for me' until it is taken back, and lists it", async () => {
    const ava = await makePerformer("Ava");
    await liking(ava);
    const one = await scene("One", ava);

    expect((await call("POST", "/api/taste/dismissals", { mediaItemId: one })).statusCode).toBe(200);
    expect((await picks()).items.map((i: { id: number }) => i.id)).not.toContain(one);
    expect((await call("GET", "/api/taste")).json().dismissed).toEqual([{ id: one, title: "One", mood: null }]);

    await call("DELETE", `/api/taste/dismissals/${one}`);
    expect((await picks()).items.map((i: { id: number }) => i.id)).toContain(one);
    expect((await call("POST", "/api/taste/dismissals", { mediaItemId: 999999 })).statusCode).toBe(404);
  });

  it("starts over on reset: forgets watching and dismissals, keeps ratings", async () => {
    const profileId = await ownerProfileId();
    const cleo = await makePerformer("Cleo");
    const watched = [await scene("W1", cleo), await scene("W2", cleo), await scene("W3", cleo)];
    await db.insert(oEvents).values(watched.map((mediaItemId) => ({ profileId, mediaItemId })));
    await scene("Cleo new", cleo);
    const loved = [await scene("R1", null, 5), await scene("R2", null, 5)];
    expect((await picks()).ready).toBe(true);

    await call("POST", "/api/taste/dismissals", { mediaItemId: watched[0] });
    await call("POST", "/api/taste/reset");
    // Only two rated videos left to go on: not enough yet.
    expect((await picks()).ready).toBe(false);
    const learned = (await call("GET", "/api/taste")).json();
    expect(learned.dismissed).toEqual([]);
    expect(learned.signals.rated).toBe(2);
    expect(learned.signals.os).toBe(0);
    expect(learned.resetAt).not.toBeNull();

    await setItemStateFor(await scene("R3", null), { rating: 5 });
    expect((await picks()).ready).toBe(true);
    expect(loved).toHaveLength(2);
  });

  it("keeps each profile's taste its own", async () => {
    const ava = await makePerformer("Ava");
    await liking(ava);
    await scene("Ava new", ava);
    const guest = await signInOtherProfile();
    expect((await picks(guest.cookie)).ready).toBe(false);

    const bea = await makePerformer("Bea");
    for (const n of [1, 2, 3]) await setItemStateFor(await scene(`Bea ${n}`, bea), { rating: 5 }, guest.profileId);
    const beaNew = await scene("Bea new", bea);
    expect((await picks(guest.cookie)).items[0].id).toBe(beaNew);
  });

  it("draws the surprise from the best of it, within the length asked for", async () => {
    const ava = await makePerformer("Ava");
    await liking(ava);
    const short = await scene("Short", ava, undefined, { durationSeconds: 300 });
    await scene("Long", ava, undefined, { durationSeconds: 4000 });

    for (let i = 0; i < 5; i++) {
      const body = (await call("GET", "/api/taste/surprise?maxDuration=600")).json();
      expect(body.ready).toBe(true);
      expect(body.item.id).toBe(short);
    }
    const none = (await call("GET", `/api/taste/surprise?maxDuration=600&exclude=${short}`)).json();
    expect(none.item).toBeNull();
  });

  it("adds a For you channel once it knows you", async () => {
    const dial = async () => ((await call("GET", "/api/channels")).json().channels as { key: string }[]).map((c) => c.key);
    expect(await dial()).not.toContain("for-you");
    const ava = await makePerformer("Ava");
    await liking(ava);
    await scene("Ava new", ava);
    expect(await dial()).toContain("for-you");
  });

  it("lets taste move close calls up More like this", async () => {
    const ava = await makePerformer("Ava");
    const bea = await makePerformer("Bea");
    const shared = await makePerformer("Shared");
    for (const n of [1, 2, 3]) await scene(`Bea loved ${n}`, bea, 5);
    const source = await scene("Source", shared);
    // Newest first without taste: the Ava one would lead.
    const withBea = await scene("With Bea", shared, undefined, { createdAt: new Date(Date.now() - 60_000) });
    await linkPerformer(withBea, bea);
    const withAva = await scene("With Ava", shared);
    await linkPerformer(withAva, ava);

    const related = (await call("GET", `/api/media-items/${source}/related?mode=rules`)).json().items.map((i: { id: number }) => i.id);
    expect(related.slice(0, 2)).toEqual([withBea, withAva]);
  });
});

describe("privacy", () => {
  it("tells the decoy nothing", async () => {
    const ava = await makePerformer("Ava");
    for (const n of [1, 2, 3]) await scene(`Loved ${n}`, ava, 5);
    await scene("New", ava);
    const { userId } = await testAccount();
    const [decoy] = await db.insert(profiles).values({ userId, name: "tester", isDecoy: true }).returning();
    const decoyCookie = await sessionCookie(userId, decoy.id);
    expect(await picks(decoyCookie)).toEqual({ ready: false, items: [], mood: null });
    expect((await call("GET", "/api/taste/surprise", undefined, decoyCookie)).json()).toEqual({ ready: false, item: null, mood: null });
    expect((await call("GET", "/api/taste", undefined, decoyCookie)).json().muses).toEqual([]);
    // No moods either: none made, and none can be chosen.
    expect((await call("GET", "/api/taste/moods", undefined, decoyCookie)).json()).toEqual({ moods: [], active: null, until: null });
    expect((await call("PUT", "/api/taste/mood", { moodId: null, until: null }, decoyCookie)).statusCode).toBe(404);
    expect((await call("GET", "/api/taste", undefined, decoyCookie)).json().moods).toEqual([]);
  });

  it("only learns from watch history since the reset", async () => {
    const profileId = await ownerProfileId();
    const ava = await makePerformer("Ava");
    const old = [await scene("O1", ava), await scene("O2", ava), await scene("O3", ava)];
    await db.insert(watchLog).values(old.map((mediaItemId) => ({ profileId, mediaItemId, hour: new Date(Date.now() - 3600_000), seconds: 1700 })));
    await db.insert(playbackStates).values(old.map((mediaItemId) => ({ profileId, mediaItemId, positionSeconds: 1800, completedAt: new Date(Date.now() - 40 * 86_400_000), playCount: 2 })));
    await scene("Ava new", ava);
    expect((await picks()).ready).toBe(true);
    await call("POST", "/api/taste/reset");
    expect((await picks()).ready).toBe(false);
  });
});
