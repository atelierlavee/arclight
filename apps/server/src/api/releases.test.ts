// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { resetDatabase, signIn, signInOtherProfile, testApp } from "../test/harness.js";
import { linkPerformer, makeItem, makeLibrary, makePerformer, makeStudio, ownerProfileId } from "../test/fixtures.js";
import { db } from "../db/client.js";
import { performers, profilePerformerState, profileStudioState, studios } from "../db/schema.js";

const CAPRICE = "aa7a527d-caa3-474e-8d00-9accb594439b";
const RAW = "800c4c53-a5cf-4063-9b92-2bed1024eaf4";
const sceneId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const daysAgo = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString().slice(0, 10);

let app: FastifyInstance;
let cookie: string;
let libraryId: number;
let asked: string[] = [];

function scene(n: number, date: string, studio = { id: "s", name: "POVdreams" }, performerIds = [CAPRICE]) {
  return {
    id: sceneId(n),
    title: `Scene ${n}`,
    date,
    images: [{ url: `https://stashdb.org/images/${n}`, width: 1920, height: 1080 }],
    studio,
    performers: performerIds.map((id) => ({ performer: { id, name: id === CAPRICE ? "Little Caprice" : "Someone", gender: "FEMALE" } })),
  };
}

beforeAll(async () => {
  app = await testApp();
});
beforeEach(async () => {
  await resetDatabase();
  cookie = await signIn();
  ({ libraryId } = await makeLibrary());
  asked = [];
  process.env.STASHDB_API_KEY = "k";
  vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => {
    const input = JSON.parse(String(init?.body)).variables.input;
    const performer = input.performers?.value?.[0];
    const studio = input.studios?.value?.[0];
    asked.push(performer ?? studio);
    const scenes =
      performer === CAPRICE
        ? [scene(1, daysAgo(3)), scene(2, daysAgo(10)), scene(3, daysAgo(400))]
        : studio === RAW
          ? [scene(4, daysAgo(1), { id: RAW, name: "Blacked Raw" }, ["99999999-9999-4999-8999-999999999999"])]
          : [];
    return Response.json({ data: { queryScenes: { scenes } } });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.STASHDB_API_KEY;
});

async function follow() {
  const profileId = await ownerProfileId();
  const p = await makePerformer("Little Caprice");
  await db.update(performers).set({ stashdbId: CAPRICE }).where(eq(performers.id, p));
  const s = await makeStudio("Blacked Raw");
  await db.update(studios).set({ stashdbId: RAW }).where(eq(studios.id, s));
  const unlinked = await makePerformer("Not Linked");
  await db.insert(profilePerformerState).values([
    { profileId, performerId: p, followedAt: new Date() },
    { profileId, performerId: unlinked, followedAt: new Date() },
  ]);
  await db.insert(profileStudioState).values({ profileId, studioId: s, followedAt: new Date() });
}

const check = (as = cookie) => app.inject({ method: "POST", url: "/api/stashdb/releases/check", headers: { cookie: as } });
const releases = async (as = cookie) => (await app.inject({ method: "GET", url: "/api/stashdb/releases", headers: { cookie: as } })).json();

describe("new releases from who you follow", () => {
  it("finds recent scenes from followed, linked performers and studios", async () => {
    await follow();
    expect((await check()).json()).toEqual({ checked: 2, found: 3 });
    expect(asked.sort()).toEqual([CAPRICE, RAW].sort());
    const body = await releases();
    expect(body.releases.map((r: { title: string }) => r.title)).toEqual(["Scene 4", "Scene 1", "Scene 2"]);
    expect(body.releases[1]).toMatchObject({ studio: "POVdreams", performers: ["Little Caprice"], url: `https://stashdb.org/scenes/${sceneId(1)}` });
    expect(body.unlinked).toEqual([expect.objectContaining({ kind: "performer", name: "Not Linked" })]);
    expect(body.checkedAt).not.toBeNull();
  });

  it("leaves out scenes already in the library", async () => {
    await follow();
    await check();
    await makeItem(libraryId, { title: "Have it", stashdbSceneId: sceneId(1) });
    expect((await releases()).releases.map((r: { title: string }) => r.title)).toEqual(["Scene 4", "Scene 2"]);
  });

  it("leaves out a scene you have but never synced, as Wanted and the calendar do", async () => {
    await follow();
    await check();
    // Her video, released the same day as Scene 1, filed without a StashDB link.
    const [caprice] = await db.select({ id: performers.id }).from(performers).where(eq(performers.stashdbId, CAPRICE));
    const mine = await makeItem(libraryId, { title: "Caprice at the villa", releaseDate: daysAgo(3) });
    await linkPerformer(mine, caprice.id);
    expect((await releases()).releases.map((r: { title: string }) => r.title)).toEqual(["Scene 4", "Scene 2"]);
  });

  it("shows each profile only who it follows", async () => {
    await follow();
    await check();
    const { cookie: guest } = await signInOtherProfile("guest");
    expect((await releases(guest)).releases).toEqual([]);
    expect((await check(guest)).statusCode).toBe(403);
  });

  it("asks nothing when nobody follows anyone linked", async () => {
    expect((await check()).json()).toEqual({ checked: 0, found: 0 });
    expect(asked).toEqual([]);
  });
});
