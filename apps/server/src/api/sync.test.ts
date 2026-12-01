// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { resetDatabase, signIn, signInOtherProfile, testApp } from "../test/harness.js";
import { makeItem, makeLibrary } from "../test/fixtures.js";
import { db } from "../db/client.js";
import { mediaItemMarkers, mediaItemPerformers, mediaItemTags, mediaItems, performers, studios, tags } from "../db/schema.js";
import { deleteItemThumbnail } from "../media/itemThumbnails.js";
import { deletePerformerImage } from "../media/performerImages.js";

/**
 * One sync per video: a StashDB scene fills the video, its cast, its studio
 * and that studio's network. StashDB is faked; nothing here goes online.
 */

const SCENE = "c10ad330-45c8-4f34-9be5-06519eb76e63";
const CAPRICE = "aa7a527d-caa3-474e-8d00-9accb594439b";
const STUDIO = "800c4c53-a5cf-4063-9b92-2bed1024eaf4";
const NETWORK = "b62bc449-c3d9-49ff-9a16-8f5b1bfa20b9";
const COVER = "https://stashdb.org/images/cover";
const PHOTO = "https://stashdb.org/images/caprice";

let app: FastifyInstance;
let cookie: string;
let itemId: number;
let libraryId: number;
let png: Buffer;
let requests: string[] = [];
let failImages = false;
let tpdbScenes: { id: string; title: string; date: string; site: { name: string }; markers?: object[] }[] = [];

function rawScene() {
  return {
    id: SCENE,
    title: "Main Event",
    details: "On her arrival at the airport…",
    date: "2020-02-13",
    images: [{ url: COVER, width: 1920, height: 1080 }],
    studio: { id: STUDIO, name: "Blacked Raw", parent: { id: NETWORK, name: "Vixen Media Group" } },
    performers: [
      {
        performer: {
          id: CAPRICE,
          name: "Little Caprice",
          disambiguation: null,
          gender: "FEMALE",
          birth_date: "1988-10-26",
          country: "CZ",
          ethnicity: "CAUCASIAN",
          eye_color: "BROWN",
          hair_color: "BRUNETTE",
          height: 160,
          band_size: 32,
          cup_size: "B",
          waist_size: 25,
          hip_size: 34,
          career_start_year: 2011,
          career_end_year: null,
          tattoos: null,
          piercings: null,
          images: [{ url: PHOTO, width: 600, height: 900 }],
        },
      },
      {
        performer: {
          id: "11111111-1111-4111-8111-111111111111",
          name: "Freddy Gong",
          disambiguation: null,
          gender: "MALE",
          birth_date: null, country: null, ethnicity: null, eye_color: null, hair_color: null, height: null,
          band_size: null, cup_size: null, waist_size: null, hip_size: null,
          career_start_year: null, career_end_year: null, tattoos: null, piercings: null, images: [],
        },
      },
    ],
    tags: [{ name: "Doggy Style" }, { name: "Interracial" }],
  };
}

beforeAll(async () => {
  app = await testApp();
  png = await sharp({ create: { width: 64, height: 36, channels: 3, background: "#336699" } }).png().toBuffer();
});

beforeEach(async () => {
  await resetDatabase();
  cookie = await signIn();
  ({ libraryId } = await makeLibrary());
  itemId = await makeItem(libraryId, { title: "xk3 92jd" });
  requests = [];
  failImages = false;
  tpdbScenes = [];
  process.env.STASHDB_API_KEY = "test-key";
  process.env.TPDB_API_KEY = "tpdb-key";
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    requests.push(url);
    if (url === "https://stashdb.org/graphql") {
      if (String(init?.body).includes("findPerformer")) {
        return Response.json({ data: { findPerformer: rawScene().performers[0].performer } });
      }
      return Response.json({ data: { findScene: rawScene() } });
    }
    if (url.startsWith("https://api.theporndb.net/scenes")) {
      const detail = url.match(/\/scenes\/([^?]+)$/);
      return Response.json(
        detail
          ? { data: tpdbScenes.find((scene) => scene.id === decodeURIComponent(detail[1])) }
          : { data: tpdbScenes.map(({ markers: _markers, ...rest }) => rest) },
      );
    }
    if (url === COVER || url === PHOTO) {
      if (failImages) return new Response("gone", { status: 500 });
      return new Response(new Uint8Array(png), { headers: { "content-type": "image/png" } });
    }
    return new Response("not found", { status: 404 });
  });
});

afterEach(async () => {
  vi.unstubAllGlobals();
  delete process.env.STASHDB_API_KEY;
  delete process.env.TPDB_API_KEY;
  for (const row of await db.select().from(mediaItems)) await deleteItemThumbnail(row.thumbnailFile);
  for (const row of await db.select().from(performers)) await deletePerformerImage(row.imageFile);
});

const ALL = {
  title: true,
  details: true,
  date: true,
  cover: true,
  studio: true,
  network: true,
  profiles: true,
  performers: [CAPRICE],
  tags: ["Doggy Style", "Interracial"],
};

const sync = (choices: object = ALL, as = cookie, id = itemId, sceneId: unknown = SCENE) =>
  app.inject({
    method: "POST",
    url: `/api/media-items/${id}/sync`,
    headers: { cookie: as },
    payload: { sceneId, choices },
  });

const item = async () => (await db.select().from(mediaItems).where(eq(mediaItems.id, itemId)))[0];

describe("POST /api/media-items/:id/sync", () => {
  it("fills the video, its cast, its studio and the network in one go", async () => {
    const res = await sync();
    expect(res.statusCode).toBe(200);
    expect(res.json().warnings).toEqual([]);

    const after = await item();
    expect(after).toMatchObject({
      title: "Main Event",
      titleSource: "user",
      description: "On her arrival at the airport…",
      releaseDate: "2020-02-13",
      stashdbSceneId: SCENE,
      studioSource: "user",
    });
    expect(after.thumbnailFile).not.toBeNull();
    expect(after.stashdbSyncedAt).not.toBeNull();

    const [studio] = await db.select().from(studios).where(eq(studios.stashdbId, STUDIO));
    const [network] = await db.select().from(studios).where(eq(studios.stashdbId, NETWORK));
    expect(studio).toMatchObject({ name: "Blacked Raw", parentId: network.id });
    expect(network).toMatchObject({ name: "Vixen Media Group", origin: "user" });
    expect(after.studioId).toBe(studio.id);

    // Only women are listed, as in the search; Freddy Gong is never created.
    const cast = await db.select().from(performers);
    expect(cast).toHaveLength(1);
    expect(cast[0]).toMatchObject({
      name: "Little Caprice",
      stashdbId: CAPRICE,
      birthdate: "1988-10-26",
      country: "Czechia",
      measurements: "32B-25-34",
      heightCm: 160,
      careerStart: 2011,
      origin: "user",
    });
    expect(cast[0].imageFile).not.toBeNull();
    expect(await db.select().from(mediaItemPerformers)).toHaveLength(1);
    expect((await db.select().from(tags)).map((t) => t.name).sort()).toEqual(["Doggy Style", "Interracial"]);
  });

  it("only fills a performer's gaps, and keeps their photo", async () => {
    await db.insert(performers).values({ name: "little caprice", country: "Mine", imageFile: "mine.jpg" });
    await sync();
    const [caprice] = await db.select().from(performers);
    expect(caprice).toMatchObject({ name: "little caprice", country: "Mine", imageFile: "mine.jpg", stashdbId: CAPRICE });
    expect(caprice.birthdate).toBe("1988-10-26");
    expect(requests).not.toContain(PHOTO);
    await db.update(performers).set({ imageFile: null }).where(eq(performers.id, caprice.id));
  });

  it("recognises a renamed performer by StashDB id", async () => {
    await sync();
    await db.update(performers).set({ name: "Caprice" });
    await sync();
    expect((await db.select().from(performers)).map((p) => p.name)).toEqual(["Caprice"]);
  });

  it("never replaces a network you set, nor creates tag case-duplicates", async () => {
    const [own] = await db.insert(studios).values({ name: "My Network", origin: "user" }).returning();
    await db.insert(studios).values({ name: "Blacked Raw", parentId: own.id });
    await db.insert(tags).values({ name: "doggy style" });

    await sync();
    const [studio] = await db.select().from(studios).where(eq(studios.name, "Blacked Raw"));
    expect(studio.parentId).toBe(own.id);
    expect(await db.select().from(studios).where(eq(studios.name, "Vixen Media Group"))).toEqual([]);
    expect((await db.select().from(tags)).map((t) => t.name).sort()).toEqual(["Interracial", "doggy style"]);
    expect(await db.select().from(mediaItemTags)).toHaveLength(2);
  });

  it("does only what is ticked", async () => {
    await sync({ date: true });
    const after = await item();
    expect(after).toMatchObject({ title: "xk3 92jd", releaseDate: "2020-02-13", studioId: null, stashdbSceneId: SCENE });
    expect(after.thumbnailFile).toBeNull();
    expect(await db.select().from(performers)).toEqual([]);
    expect(await db.select().from(tags)).toEqual([]);
  });

  it("keeps the details when a picture can't be downloaded", async () => {
    failImages = true;
    const res = await sync();
    expect(res.statusCode).toBe(200);
    expect(res.json().warnings).toHaveLength(2);
    expect((await item()).title).toBe("Main Event");
  });

  it("refuses a bad scene id before asking StashDB", async () => {
    for (const bad of ["https://evil.example", "", 7]) expect((await sync(ALL, cookie, itemId, bad)).statusCode).toBe(400);
    expect(requests).toEqual([]);
  });

  it("is the owner's alone, and can't reach a hidden video", async () => {
    const { cookie: guest } = await signInOtherProfile("guest");
    expect((await sync(ALL, guest)).statusCode).toBe(403);
    const hidden = await makeItem(libraryId, { title: "Hidden", hiddenAt: new Date() });
    expect((await sync(ALL, cookie, hidden)).statusCode).toBe(404);
    expect(requests).toEqual([]);
  });
});

describe("chapters from the confirmed match", () => {
  const mainEvent = {
    id: "tpdb-1",
    title: "Main Event",
    date: "2020-02-13",
    site: { name: "Blacked Raw" },
    markers: [
      { title: "Blowjob", start_time: 519, end_time: 600 },
      { title: "Missionary", start_time: 921, end_time: null },
    ],
  };

  it("finds them with the studio and date the sync just set", async () => {
    // Checked before, with nothing to go on: a sync asks again.
    await db.update(mediaItems).set({ tpdbCheckedAt: new Date() }).where(eq(mediaItems.id, itemId));
    tpdbScenes = [mainEvent];
    const res = await sync({ ...ALL, chapters: true });
    expect(res.json().chapters).toEqual({ status: "found", count: 2 });
    expect(res.json().changed).toContain("chapters (2)");
    const markers = await db.select().from(mediaItemMarkers).where(eq(mediaItemMarkers.mediaItemId, itemId));
    expect(markers.map((m) => m.title).sort()).toEqual(["Blowjob", "Missionary"]);
    expect((await item()).tpdbSceneId).toBe("tpdb-1");
  });

  it("keeps the chapters a video has when a re-sync finds no sure match", async () => {
    await db.insert(mediaItemMarkers).values({ mediaItemId: itemId, title: "Kept", startSeconds: 10 });
    tpdbScenes = [{ ...mainEvent, date: "2021-01-01" }];
    const res = await sync({ ...ALL, chapters: true });
    expect(res.json().chapters).toEqual({ status: "no-match" });
    expect((await db.select().from(mediaItemMarkers)).map((m) => m.title)).toEqual(["Kept"]);
  });

  it("isn't asked for unless ticked", async () => {
    tpdbScenes = [mainEvent];
    const res = await sync(ALL);
    expect(res.json().chapters).toBeNull();
    expect(requests.some((url) => url.includes("theporndb"))).toBe(false);
  });
});

describe("POST /api/performers/:id/stashdb", () => {
  const link = (id: number, body: object, as = cookie) =>
    app.inject({ method: "POST", url: `/api/performers/${id}/stashdb`, headers: { cookie: as }, payload: body });

  it("links a performer and takes StashDB's photo", async () => {
    const [p] = await db.insert(performers).values({ name: "Little Caprice" }).returning();
    const res = await link(p.id, { stashdbId: CAPRICE, photo: true });
    expect(res.json()).toEqual({ ok: true, photo: true });
    const [after] = await db.select().from(performers);
    expect(after.stashdbId).toBe(CAPRICE);
    expect(after.imageFile).not.toBeNull();
    expect(requests).toContain(PHOTO);
  });

  it("links without touching the photo unless asked", async () => {
    const [p] = await db.insert(performers).values({ name: "Little Caprice" }).returning();
    expect((await link(p.id, { stashdbId: CAPRICE })).json()).toEqual({ ok: true, photo: false });
    expect(requests).toEqual([]);
  });

  it("won't link one StashDB performer to two of yours", async () => {
    await db.insert(performers).values({ name: "Caprice", stashdbId: CAPRICE });
    const [other] = await db.insert(performers).values({ name: "Someone" }).returning();
    expect((await link(other.id, { stashdbId: CAPRICE })).statusCode).toBe(409);
  });

  it("is the owner's alone, and checks the id", async () => {
    const [p] = await db.insert(performers).values({ name: "Little Caprice" }).returning();
    expect((await link(p.id, { stashdbId: "nope" })).statusCode).toBe(400);
    const { cookie: guest } = await signInOtherProfile("guest");
    expect((await link(p.id, { stashdbId: CAPRICE }, guest)).statusCode).toBe(403);
  });
});

describe("GET /api/stashdb/scenes/:id", () => {
  it("shows what the library already has of the scene", async () => {
    const [caprice] = await db.insert(performers).values({ name: "Little Caprice", country: "Mine" }).returning();
    await db.insert(mediaItemPerformers).values({ mediaItemId: itemId, performerId: caprice.id });
    await db.insert(studios).values({ name: "blacked raw" });
    await db.insert(tags).values({ name: "interracial" });

    const res = await app.inject({ method: "GET", url: `/api/stashdb/scenes/${SCENE}?itemId=${itemId}`, headers: { cookie } });
    expect(res.statusCode, res.body).toBe(200);
    const { scene, library } = res.json();
    expect(scene).toMatchObject({ title: "Main Event", date: "2020-02-13", image: COVER });
    expect(scene.studio).toEqual({ id: STUDIO, name: "Blacked Raw", network: { id: NETWORK, name: "Vixen Media Group" } });
    expect(library.performers).toEqual([
      expect.objectContaining({ stashdbId: CAPRICE, performerId: caprice.id, onVideo: true, hasPhoto: false }),
    ]);
    expect(library.performers[0].fills).toContain("birthdate");
    expect(library.performers[0].fills).not.toContain("country");
    expect(library.studio).toMatchObject({ libraryName: "blacked raw", hasNetwork: false, networkInLibrary: false });
    expect(library.chapters).toEqual({ available: true, current: 0 });
    expect(library.tags).toEqual([
      { name: "Doggy Style", inLibrary: false, onVideo: false },
      { name: "Interracial", inLibrary: true, onVideo: false },
    ]);
  });

  it("answers 404 for a hidden video", async () => {
    const hidden = await makeItem(libraryId, { title: "Hidden", hiddenAt: new Date() });
    const res = await app.inject({ method: "GET", url: `/api/stashdb/scenes/${SCENE}?itemId=${hidden}`, headers: { cookie } });
    expect(res.statusCode).toBe(404);
  });
});
