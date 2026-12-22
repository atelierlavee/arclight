// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { eq, sql } from "drizzle-orm";
import { resetDatabase, sessionCookie, signIn, signInOtherProfile, testAccount, testApp } from "../test/harness.js";
import { linkPerformer, linkTag, makeItem, makeLibrary, makePerformer, makeTag, ownerProfileId } from "../test/fixtures.js";
import { db } from "../db/client.js";
import { mapPoints, mediaItemEmbeddings, mediaItems, playbackStates, profiles } from "../db/schema.js";
import { EMBED_MODEL } from "../ai/ollama.js";
import { notePlayback, resetBusyForTest } from "../ai/busy.js";
import { buildMap, layOut, placeNewcomers, regions, runMapPass } from "./map.js";
import { forgetTaste } from "./taste.js";

let app: FastifyInstance;
let cookie: string;
let libraryId: number;

beforeAll(async () => {
  app = await testApp();
});
beforeEach(async () => {
  await resetDatabase();
  forgetTaste();
  resetBusyForTest();
  cookie = await signIn();
  ({ libraryId } = await makeLibrary());
});

const call = (method: "GET" | "POST" | "PATCH", url: string, body?: unknown, as = cookie) =>
  app.inject({ method, url, headers: { cookie: as }, ...(body !== undefined ? { payload: body as object } : {}) });

type MapBody = {
  ready: boolean;
  canEdit: boolean;
  source: string;
  points: { id: number; x: number; y: number; region: number; title: string; watched: boolean; taste: number | null }[];
  regions: { id: number; name: string; size: number; x: number; y: number; watchedShare: number }[];
};
const getMap = async (as = cookie) => (await call("GET", "/api/map", undefined, as)).json() as MapBody;

/** Two kinds of scene: outdoor beach ones with one muse, lingerie ones with another. */
async function twoKinds(each = 8) {
  const [outdoor, beach, lingerie] = [await makeTag("Outdoor"), await makeTag("Beach"), await makeTag("Lingerie")];
  const [ava, bea] = [await makePerformer("Ava"), await makePerformer("Bea")];
  const sun: number[] = [];
  const silk: number[] = [];
  for (let i = 0; i < each; i++) {
    const a = await makeItem(libraryId, { title: `Sun ${i}` });
    await linkTag(a, outdoor);
    await linkTag(a, beach);
    await linkPerformer(a, ava);
    sun.push(a);
    const b = await makeItem(libraryId, { title: `Silk ${i}` });
    await linkTag(b, lingerie);
    await linkPerformer(b, bea);
    silk.push(b);
  }
  return { sun, silk, lingerie };
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

describe("laying out", () => {
  it("has nothing to show before the first layout", async () => {
    expect((await getMap()).ready).toBe(false);
  });

  it("puts alike scenes together, in regions named after what sets them apart", async () => {
    const { sun, silk } = await twoKinds();
    await buildMap();
    const body = await getMap();
    expect(body.ready).toBe(true);
    expect(body.source).toBe("details");
    expect(body.points).toHaveLength(16);

    const at = new Map(body.points.map((p) => [p.id, p]));
    const within = mean(sun.flatMap((a) => sun.filter((b) => b !== a).map((b) => dist(at.get(a)!, at.get(b)!))));
    const across = mean(sun.flatMap((a) => silk.map((b) => dist(at.get(a)!, at.get(b)!))));
    expect(within).toBeLessThan(across / 2);

    // Each kind falls in a region of its own, named for it.
    const regionOf = (ids: number[]) => new Set(ids.map((id) => at.get(id)!.region));
    expect(regionOf(sun).size).toBe(1);
    expect(regionOf(silk).size).toBe(1);
    const names = body.regions.map((r) => r.name);
    expect(names).toHaveLength(2);
    expect(names).toContain("Lingerie");
    expect(names).toContainEqual(expect.stringMatching(/^(Beach · Outdoor|Outdoor · Beach)$/));
    for (const p of body.points) {
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.x).toBeLessThanOrEqual(1000);
    }
  });

  it("goes by meaning when the vectors are there", async () => {
    const along = (axis: number) => JSON.stringify(Array.from({ length: 768 }, (_, i) => (i === axis ? 1 : 0)));
    const ids: number[] = [];
    for (let i = 0; i < 12; i++) {
      const id = await makeItem(libraryId, { title: `V${i}` });
      await db.insert(mediaItemEmbeddings).values({
        mediaItemId: id,
        model: EMBED_MODEL,
        sourceHash: "x",
        embedding: sql`${along(i % 2)}::vector` as unknown as number[],
      });
      ids.push(id);
    }
    await buildMap();
    const body = await getMap();
    expect(body.source).toBe("vectors");
    const at = new Map(body.points.map((p) => [p.id, p]));
    const even = ids.filter((_, i) => i % 2 === 0);
    const odd = ids.filter((_, i) => i % 2 === 1);
    expect(new Set(even.map((id) => at.get(id)!.region)).size).toBe(1);
    expect(at.get(even[0])!.region).not.toBe(at.get(odd[0])!.region);
  });

  it("places a new video beside its kind without moving the rest", async () => {
    const { silk, lingerie } = await twoKinds();
    await buildMap();
    const before = await getMap();
    const fresh = await makeItem(libraryId, { title: "Silk new" });
    await linkTag(fresh, lingerie);

    expect(await placeNewcomers()).toBe(1);
    const after = await getMap();
    const placed = after.points.find((p) => p.id === fresh)!;
    const silkRegion = after.points.find((p) => p.id === silk[0])!.region;
    expect(placed.region).toBe(silkRegion);
    const centre = after.regions.find((r) => r.id === silkRegion)!;
    expect(dist(placed, centre)).toBeLessThan(150);
    for (const p of before.points) expect(after.points.find((q) => q.id === p.id)).toMatchObject({ x: p.x, y: p.y });
  });

  it("waits while something plays, then builds once and places newcomers after", async () => {
    await twoKinds(4);
    notePlayback();
    expect(await runMapPass()).toBe("busy");
    resetBusyForTest();
    expect(await runMapPass()).toBe("built");
    expect(await runMapPass()).toBe("nothing");
    await makeItem(libraryId, { title: "One more" });
    expect(await runMapPass()).toBe("placed");
  });

  it("keeps a small library on a ring, and k-means regions numbered biggest first", async () => {
    const ring = await layOut([[1, 0], [0, 1], [1, 1]]);
    expect(ring).toHaveLength(3);
    const labels = regions([[0, 0], [1, 1], [0, 1], [900, 900], [901, 899], [100, 0], [0, 100], [50, 50]] as [number, number][]);
    expect(Math.min(...labels)).toBe(1);
    expect(labels.filter((l) => l === 1).length).toBeGreaterThanOrEqual(labels.filter((l) => l === 2).length);
  });
});

describe("what each profile sees", () => {
  it("shows only what the profile may see, with its own watched state and taste", async () => {
    const { sun, silk } = await twoKinds();
    await buildMap();
    await db.update(mediaItems).set({ missingSince: new Date() }).where(eq(mediaItems.id, silk[0]));
    const profileId = await ownerProfileId();
    await db.insert(playbackStates).values({ profileId, mediaItemId: sun[0], positionSeconds: 100, completedAt: new Date(), playCount: 1 });

    const body = await getMap();
    expect(body.points.map((p) => p.id)).not.toContain(silk[0]);
    expect(body.points.find((p) => p.id === sun[0])!.watched).toBe(true);
    expect(body.points.every((p) => p.taste === null)).toBe(true);
    const guest = await signInOtherProfile();
    expect((await getMap(guest.cookie)).points.find((p) => p.id === sun[0])!.watched).toBe(false);
  });

  it("lights up a muse, tag or studio by name", async () => {
    const { silk } = await twoKinds();
    await buildMap();
    const body = (await call("GET", "/api/map/highlight?q=linger")).json();
    expect(body.match).toMatchObject({ kind: "tag", name: "Lingerie" });
    expect(body.ids.sort()).toEqual([...silk].sort());
    expect((await call("GET", "/api/map/highlight?q=bea")).json().match).toMatchObject({ kind: "muse", name: "Bea" });
  });

  it("lets the owner rename a region, keeps the name through a re-layout, and nobody else", async () => {
    await twoKinds();
    await buildMap();
    const region = (await getMap()).regions[0];
    expect((await getMap()).canEdit).toBe(true);
    const renamed = await call("PATCH", `/api/map/regions/${region.id}`, { name: "Sunlit" });
    expect(renamed.json()).toEqual({ id: region.id, name: "Sunlit" });
    await buildMap();
    expect((await getMap()).regions.map((r) => r.name)).toContain("Sunlit");

    const guest = await signInOtherProfile();
    expect((await call("PATCH", `/api/map/regions/${region.id}`, { name: "Mine" }, guest.cookie)).statusCode).toBe(403);
    expect((await getMap(guest.cookie)).canEdit).toBe(false);
    expect((await call("PATCH", `/api/map/regions/${region.id}`, { name: "" })).statusCode).toBe(400);
    await call("PATCH", `/api/map/regions/${region.id}`, { name: null });
    expect((await getMap()).regions.map((r) => r.name)).not.toContain("Sunlit");
  });

  it("shows the decoy an empty map", async () => {
    await twoKinds(3);
    await buildMap();
    const { userId } = await testAccount();
    const [decoy] = await db.insert(profiles).values({ userId, name: "tester", isDecoy: true }).returning();
    const decoyCookie = await sessionCookie(userId, decoy.id);
    expect((await getMap(decoyCookie)).ready).toBe(false);
    expect((await call("GET", "/api/map/highlight?q=Ava", undefined, decoyCookie)).json().ids).toEqual([]);
    expect(await db.select().from(mapPoints)).toHaveLength(6);
  });
});
