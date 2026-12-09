// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { resetDatabase, signIn, signInOtherProfile, testApp } from "../test/harness.js";
import { linkPerformer, makeItem, makeLibrary, makePerformer, makeStudio, ownerProfileId } from "../test/fixtures.js";
import { db } from "../db/client.js";
import { performers, profilePerformerState, profileStudioState, stashdbReleases, stashdbScenes, studios } from "../db/schema.js";

const CAPRICE = "aa7a527d-caa3-474e-8d00-9accb594439b";
const MARLEY = "bb7a527d-caa3-474e-8d00-9accb594439b";
const JIA = "cc7a527d-caa3-474e-8d00-9accb594439b";
const ONCE = "dd7a527d-caa3-474e-8d00-9accb594439b";
const MAN = "ee7a527d-caa3-474e-8d00-9accb594439b";
const VIXEN = "11111111-1111-4111-8111-111111111111";
const RAW = "22222222-2222-4222-8222-222222222222";
const sceneId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const daysFromNow = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);

const NAMES: Record<string, string> = {
  [CAPRICE]: "Little Caprice",
  [MARLEY]: "Marley Brinx",
  [JIA]: "Jia Lissa",
  [ONCE]: "Once Only",
  [MAN]: "Some Guy",
};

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
  process.env.STASHDB_API_KEY = "k";
  vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => {
    const { query, variables } = JSON.parse(String(init?.body));
    if (query.includes("queryStudios")) {
      return Response.json({
        data: {
          queryStudios: {
            studios: [{ id: VIXEN, name: "Vixen", parent: { name: "Vixen Media Group" }, images: [], urls: [{ url: "https://vixen.com" }] }],
          },
        },
      });
    }
    if (query.includes("findPerformer")) {
      return Response.json({ data: { findPerformer: { id: variables.id, name: NAMES[variables.id] ?? "Who", gender: "FEMALE", images: [] } } });
    }
    return Response.json({ data: { queryScenes: { count: 0, scenes: [] } } });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.STASHDB_API_KEY;
});

const get = async (url: string, as = cookie) => (await app.inject({ method: "GET", url, headers: { cookie: as } })).json();

async function linked(name: string, stashdbId: string): Promise<number> {
  const id = await makePerformer(name);
  await db.update(performers).set({ stashdbId }).where(eq(performers.id, id));
  return id;
}
async function follow(performerId: number) {
  await db.insert(profilePerformerState).values({ profileId: await ownerProfileId(), performerId, followedAt: new Date() });
}
/** A cached StashDB scene, with its cast. */
async function cached(n: number, date: string, cast: string[], studio = "Vixen", title = `Scene ${n}`) {
  await db.insert(stashdbScenes).values({
    sceneId: sceneId(n),
    title,
    date,
    studioName: studio,
    studioStashdbId: studio === "Vixen" ? VIXEN : null,
    performerStashdbIds: cast,
    performerNames: cast.filter((id) => id !== MAN).map((id) => NAMES[id]),
    cast: cast.map((id) => ({ id, name: NAMES[id], gender: id === MAN ? "MALE" : "FEMALE" })),
  });
}
/** Vixen is collected: a video of theirs is here. */
async function collectVixen() {
  await makeItem(libraryId, { title: "A Vixen video", studioId: await makeStudio("Vixen") });
}

describe("release calendar", () => {
  it("shows scenes of who you follow, upcoming ones too, marking what you have", async () => {
    const caprice = await linked("Little Caprice", CAPRICE);
    await follow(caprice);
    await cached(1, daysFromNow(10), [CAPRICE], "Vixen", "Coming Soon");
    await cached(2, daysFromNow(-5), [CAPRICE], "Vixen", "Just Out");
    await cached(3, daysFromNow(-200), [CAPRICE], "Vixen", "Long Ago");
    await cached(4, daysFromNow(-3), [JIA], "Vixen", "Not Followed");
    const have = await makeItem(libraryId, { title: "Just Out", releaseDate: daysFromNow(-5) });
    await linkPerformer(have, caprice);

    const body = await get("/api/stashdb/calendar");
    expect(body.following).toBe(true);
    expect(body.scenes.map((s: { title: string; owned: boolean }) => [s.title, s.owned])).toEqual([
      ["Coming Soon", false],
      ["Just Out", true],
    ]);
    expect(body.scenes[0].sources).toEqual(["Little Caprice"]);
    // Catalogue scenes weren't found by the daily check, so none is "new".
    expect(body.scenes.every((s: { foundAt: string | null }) => s.foundAt === null)).toBe(true);
  });

  it("includes new releases of studios you follow", async () => {
    const studio = await makeStudio("Blacked Raw");
    await db.update(studios).set({ stashdbId: RAW }).where(eq(studios.id, studio));
    await db.insert(profileStudioState).values({ profileId: await ownerProfileId(), studioId: studio, followedAt: new Date() });
    await db.insert(stashdbReleases).values({
      sceneId: sceneId(9),
      title: "Raw One",
      date: daysFromNow(-1),
      studioName: "Blacked Raw",
      studioStashdbId: RAW,
      performerStashdbIds: [JIA],
      performerNames: ["Jia Lissa"],
    });
    const { scenes } = await get("/api/stashdb/calendar");
    expect(scenes.map((s: { title: string }) => s.title)).toEqual(["Raw One"]);
    // Followed for its studio, not for Jia, so only the studio is its source.
    expect(scenes[0].sources).toEqual(["Blacked Raw"]);
    // Found by the daily check: it carries when, for the "new" marks.
    expect(Number.isNaN(Date.parse(scenes[0].foundAt))).toBe(false);
  });

  it("is each profile's own", async () => {
    await follow(await linked("Little Caprice", CAPRICE));
    await cached(1, daysFromNow(-1), [CAPRICE]);
    const { cookie: guest } = await signInOtherProfile("guest");
    expect(await get("/api/stashdb/calendar", guest)).toMatchObject({ following: false, scenes: [] });
  });
});

describe("wanted alerts", () => {
  it("counts Wanted scenes out in the last two weeks", async () => {
    await collectVixen();
    await follow(await linked("Little Caprice", CAPRICE));
    await cached(1, daysFromNow(-2), [CAPRICE]);
    await cached(2, daysFromNow(-6), [CAPRICE]);
    await cached(3, daysFromNow(-60), [CAPRICE]);
    await cached(4, daysFromNow(5), [CAPRICE]);
    await cached(5, daysFromNow(-1), [CAPRICE], "Elsewhere");
    expect(await get("/api/stashdb/missing/summary")).toEqual({ count: 2, newest: daysFromNow(-2) });
  });
});

describe("performers to follow", () => {
  it("ranks who most often shares a scene with who you follow, at studios you collect", async () => {
    await collectVixen();
    await follow(await linked("Little Caprice", CAPRICE));
    const jiaHere = await makePerformer("jia lissa");
    await cached(1, "2024-01-01", [CAPRICE, MARLEY, MAN]);
    await cached(2, "2024-01-02", [CAPRICE, MARLEY]);
    await cached(3, "2024-01-03", [CAPRICE, MARLEY]);
    await cached(4, "2024-01-04", [CAPRICE, JIA]);
    await cached(5, "2024-01-05", [CAPRICE, JIA]);
    await cached(6, "2024-01-06", [CAPRICE, ONCE]);
    await cached(7, "2024-01-07", [CAPRICE, ONCE], "Elsewhere");

    const { performers: suggested } = await get("/api/stashdb/suggested-performers");
    expect(suggested).toEqual([
      { stashdbId: MARLEY, name: "Marley Brinx", scenes: 3, with: ["Little Caprice"], local: null },
      // Matched to the performer here by name.
      { stashdbId: JIA, name: "jia lissa", scenes: 2, with: ["Little Caprice"], local: { id: jiaHere, hasImage: false } },
    ]);
  });

  it("follows someone from StashDB, adding them linked when they aren't here", async () => {
    const res = await app.inject({ method: "POST", url: `/api/stashdb/performers/${MARLEY}/follow`, headers: { cookie } });
    expect(res.statusCode).toBe(200);
    const [added] = await db.select().from(performers).where(eq(performers.id, res.json().performerId));
    expect(added).toMatchObject({ name: "Marley Brinx", stashdbId: MARLEY, origin: "user" });
    const [state] = await db.select().from(profilePerformerState).where(eq(profilePerformerState.performerId, added.id));
    expect(state.followedAt).not.toBeNull();
  });

  it("links the performer already here by name instead of adding another", async () => {
    const here = await makePerformer("Marley Brinx");
    const res = await app.inject({ method: "POST", url: `/api/stashdb/performers/${MARLEY}/follow`, headers: { cookie } });
    expect(res.json().performerId).toBe(here);
    const [row] = await db.select().from(performers).where(eq(performers.id, here));
    expect(row.stashdbId).toBe(MARLEY);
  });

  it("lets only the owner add someone from StashDB", async () => {
    const { cookie: guest } = await signInOtherProfile("guest");
    const res = await app.inject({ method: "POST", url: `/api/stashdb/performers/${MARLEY}/follow`, headers: { cookie: guest } });
    expect(res.statusCode).toBe(403);
  });
});

describe("studio linking", () => {
  it("finds a studio on StashDB and links it, refusing one linked elsewhere", async () => {
    const vixen = await makeStudio("Vixen");
    const other = await makeStudio("Vixen Again");
    expect((await get("/api/stashdb/studios?q=vixen")).studios).toEqual([
      { id: VIXEN, name: "Vixen", parent: "Vixen Media Group", image: null, url: "https://vixen.com" },
    ]);

    const link = (id: number, stashdbId: string | null) =>
      app.inject({ method: "POST", url: `/api/studios/${id}/stashdb`, headers: { cookie }, payload: { stashdbId } });
    expect((await link(vixen, VIXEN)).statusCode).toBe(200);
    expect((await get(`/api/studios/${vixen}`)).stashdbId).toBe(VIXEN);
    expect((await link(other, VIXEN)).statusCode).toBe(409);
    expect((await link(vixen, null)).statusCode).toBe(200);
    expect((await get(`/api/studios/${vixen}`)).stashdbId).toBeNull();
    expect((await link(vixen, "not-an-id")).statusCode).toBe(400);
  });

  it("is the owner's to change", async () => {
    const vixen = await makeStudio("Vixen");
    const { cookie: guest } = await signInOtherProfile("guest");
    const res = await app.inject({ method: "POST", url: `/api/studios/${vixen}/stashdb`, headers: { cookie: guest }, payload: { stashdbId: VIXEN } });
    expect(res.statusCode).toBe(403);
  });
});
