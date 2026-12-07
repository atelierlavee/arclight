// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { resetDatabase, signIn, signInOtherProfile, testApp } from "../test/harness.js";
import {
  attachFile,
  linkPerformer,
  makeItem,
  makeLibrary,
  makePerformer,
  makePhoto,
  makeStudio,
  ownerProfileId,
} from "../test/fixtures.js";
import { db } from "../db/client.js";
import { mediaItems, performers, profilePerformerState } from "../db/schema.js";
import { normaliseTitle, titlesMatch } from "../library/missingScenes.js";

const CAPRICE = "aa7a527d-caa3-474e-8d00-9accb594439b";
const sceneId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

let app: FastifyInstance;
let cookie: string;
let libraryId: number;
let rootId: number;
let pages: number[] = [];
/** What StashDB "has" for Caprice, newest first. */
let catalogue: ReturnType<typeof scene>[] = [];

function scene(n: number, title: string, date: string, studio = "Vixen") {
  return {
    id: sceneId(n),
    title,
    date,
    images: [{ url: `https://stashdb.org/images/${n}`, width: 1920, height: 1080 }],
    studio: { id: `studio-${studio}`, name: studio },
    performers: [{ performer: { id: CAPRICE, name: "Little Caprice", gender: "FEMALE" } }],
  };
}

beforeAll(async () => {
  app = await testApp();
});
beforeEach(async () => {
  await resetDatabase();
  cookie = await signIn();
  ({ libraryId, rootId } = await makeLibrary());
  pages = [];
  catalogue = [
    scene(1, "Synced One", "2024-05-01"),
    scene(2, "Same Day Different Name", "2023-03-03"),
    scene(3, "A Long Evening In Prague", "2022-02-02"),
    scene(4, "Truly Missing Scene", "2021-01-01"),
    scene(5, "Hidden By Me", "2020-01-01"),
    // A studio with nothing here: not suggested.
    scene(6, "Somewhere You Don't Collect", "2019-01-01", "Elsewhere"),
  ];
  // Vixen is collected: a video of theirs is here (of someone else).
  await makeItem(libraryId, { title: "Another Vixen video", studioId: await makeStudio("vixen") });
  process.env.STASHDB_API_KEY = "k";
  vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => {
    const input = JSON.parse(String(init?.body)).variables.input;
    pages.push(input.page);
    const start = (input.page - 1) * input.per_page;
    return Response.json({
      data: { queryScenes: { count: catalogue.length, scenes: catalogue.slice(start, start + input.per_page) } },
    });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.STASHDB_API_KEY;
});

async function linkedCaprice(): Promise<number> {
  const id = await makePerformer("Little Caprice");
  await db.update(performers).set({ stashdbId: CAPRICE }).where(eq(performers.id, id));
  return id;
}

async function follow(performerId: number) {
  await db.insert(profilePerformerState).values({ profileId: await ownerProfileId(), performerId, followedAt: new Date() });
}

async function ownSome(performerId: number) {
  const synced = await makeItem(libraryId, { title: "Whatever", stashdbSceneId: sceneId(1) });
  const sameDay = await makeItem(libraryId, { title: "caprice_0303", releaseDate: "2023-03-03" });
  const byFile = await makeItem(libraryId, { title: "Untitled" });
  await attachFile(byFile, rootId, "/lib/Vixen - Little Caprice - A Long Evening in Prague (1080p).mp4");
  for (const item of [synced, sameDay, byFile]) await linkPerformer(item, performerId);
  // A photo on the missing scene's date is not the scene.
  const photo = await makePhoto(libraryId);
  await db.update(mediaItems).set({ releaseDate: "2021-01-01" }).where(eq(mediaItems.id, photo));
  await linkPerformer(photo, performerId);
}

const forPerformer = (id: number, as = cookie) =>
  app.inject({ method: "GET", url: `/api/performers/${id}/missing-scenes`, headers: { cookie: as } });
const library = async (as = cookie) =>
  (await app.inject({ method: "GET", url: "/api/stashdb/missing", headers: { cookie: as } })).json();
const titles = (scenes: { title: string }[]) => scenes.map((s) => s.title);

describe("scenes you don't have", () => {
  it("lists a performer's StashDB scenes minus the ones you have, by id, date or title", async () => {
    const performer = await linkedCaprice();
    await ownSome(performer);
    await app.inject({ method: "PUT", url: `/api/stashdb/releases/${sceneId(5)}/dismiss`, headers: { cookie } });

    const body = (await forPerformer(performer)).json();
    expect(body).toMatchObject({ configured: true, linked: true, total: 6 });
    expect(body.checkedAt).not.toBeNull();
    expect(titles(body.missing)).toEqual(["Truly Missing Scene"]);
    // The three ownSome adds: by StashDB id, by date, by file name.
    expect(body.owned).toBe(3);
    expect(body.missing[0]).toMatchObject({
      url: `https://stashdb.org/scenes/${sceneId(4)}`,
      studio: "Vixen",
      performers: ["Little Caprice"],
      image: "https://stashdb.org/images/4",
    });
  });

  it("fetches the catalogue once, then answers from what it kept", async () => {
    const performer = await linkedCaprice();
    await forPerformer(performer);
    await forPerformer(performer);
    expect(pages).toEqual([1]);
  });

  it("pages through a long catalogue", async () => {
    catalogue = Array.from({ length: 230 }, (_, i) => scene(i + 1, `Scene ${i + 1}`, "2020-01-01"));
    const performer = await linkedCaprice();
    const body = (await forPerformer(performer)).json();
    expect(pages).toEqual([1, 2, 3]);
    expect(body.missing).toHaveLength(230);
  });

  it("says when a performer isn't linked, and asks StashDB nothing", async () => {
    const performer = await makePerformer("Nobody");
    expect((await forPerformer(performer)).json()).toMatchObject({ linked: false, missing: [] });
    expect(pages).toEqual([]);
  });

  it("gathers the performers you follow on one page, from what was fetched", async () => {
    const performer = await linkedCaprice();
    expect((await library()).performers).toEqual([]);
    await follow(performer);
    const refresh = await app.inject({ method: "POST", url: "/api/stashdb/missing/refresh", headers: { cookie } });
    expect(refresh.json()).toEqual({ checked: 1 });

    const body = await library();
    expect(body.performers).toHaveLength(1);
    expect(body.performers[0].performer).toEqual({ id: performer, name: "Little Caprice" });
    expect(body.performers[0].missing).toHaveLength(5);
    expect(body.performers[0].count).toBe(5);
    expect(body.performers[0].owned).toBe(0);
    expect(body.complete).toEqual([]);
    expect(body.total).toBe(5);
  });

  it("leaves performers you don't follow off the Wanted page, and each profile sees its own follows", async () => {
    const performer = await linkedCaprice();
    await linkPerformer(await makeItem(libraryId, { title: "Something else" }), performer);
    await app.inject({ method: "POST", url: "/api/stashdb/missing/refresh", headers: { cookie } });
    expect((await library()).performers).toEqual([]);
    await follow(performer);
    expect((await library()).performers).toHaveLength(1);
    const { cookie: guest } = await signInOtherProfile("guest");
    expect((await library(guest)).performers).toEqual([]);
  });

  it("carries only the newest few per performer on the library-wide list, with the full count", async () => {
    catalogue = Array.from({ length: 45 }, (_, i) => scene(i + 1, `Scene ${i + 1}`, "2020-01-01"));
    const performer = await linkedCaprice();
    await follow(performer);
    await app.inject({ method: "POST", url: "/api/stashdb/missing/refresh", headers: { cookie } });
    const [group] = (await library()).performers;
    expect(group.count).toBe(45);
    expect(group.missing).toHaveLength(30);
  });

  it("lets only the owner spend the key on a refresh", async () => {
    const { cookie: guest } = await signInOtherProfile("guest");
    const refresh = await app.inject({ method: "POST", url: "/api/stashdb/missing/refresh", headers: { cookie: guest } });
    expect(refresh.statusCode).toBe(403);
  });
});

describe("loose title matching", () => {
  it("compares titles without case, accents or punctuation", () => {
    expect(normaliseTitle("Côte d'Azur: Part 2!")).toBe("cote d azur part 2");
    expect(normaliseTitle("clip.mp4")).toBe("clip");
  });

  it("finds a title inside a file name, but only whole words and not when it's short", () => {
    const file = normaliseTitle("Vixen - Little Caprice - A Long Evening in Prague (1080p).mp4");
    expect(titlesMatch(file, normaliseTitle("A Long Evening In Prague"))).toBe(true);
    expect(titlesMatch(file, normaliseTitle("Prague"))).toBe(false);
    expect(titlesMatch(normaliseTitle("Hot"), normaliseTitle("Hot"))).toBe(true);
    expect(titlesMatch(normaliseTitle("A Long Evening"), normaliseTitle("A Long Evening In Prague"))).toBe(true);
  });
});
