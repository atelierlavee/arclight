// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { resetDatabase, sessionCookie, signIn, testAccount, testApp } from "../test/harness.js";
import { attachFile, linkPerformer, makeItem, makeLibrary, makePerformer, makePhoto } from "../test/fixtures.js";
import { db } from "../db/client.js";
import { albums, mediaItemMarkers, mediaItems, photoEmbeddings, profileCuts, profiles, videoFrameEmbeddings, visualIndex } from "../db/schema.js";
import { APP_DATA_ROOT, cacheFilename, SPRITES_DIR } from "../media/cache.js";
import { notePlayback, resetBusyForTest } from "./busy.js";
import { IMAGE_MODEL } from "./clip.js";
import { runImagePass } from "./imageQueue.js";
import { splitQuery } from "./visualSearch.js";
import { runTool } from "./ask/tools.js";

/**
 * Visual search against the real database, with CLIP replaced by a fake
 * that puts each picture and word on a known axis: "shower" is axis 0,
 * "pool" axis 1, "lingerie" axis 2. Sprite tiles 0 and 1 are the same
 * shower shot (so one is dropped as the same moment), tile 2 is the pool;
 * every photo is lingerie.
 */
// A data folder of its own: the sprites and thumbnails written here must not
// land in the shared one, where cache.test.ts clears and counts everything.
vi.hoisted(() => {
  process.env.APP_DATA_DIR = `${process.env.TMPDIR ?? "/tmp"}/arclight-visual-test-${process.pid}`;
});

const fake = vi.hoisted(() => ({ imageCalls: 0, onImages: null as (() => void) | null }));

vi.mock("./clip.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("./clip.js")>();
  const axis = (n: number) => Array.from({ length: 512 }, (_, i) => (i === n ? 1 : 0));
  return {
    ...real,
    embedImages: async (sources: { buffer: Buffer; crop?: { left: number } }[]) => {
      fake.imageCalls++;
      fake.onImages?.();
      return Promise.all(
        sources.map(async (s) => {
          if (s.crop) return axis([0, 0, 1][s.crop.left / 160]);
          // A whole frame goes by its colour: red is the shower, blue the pool.
          const { channels } = await (await import("sharp")).default(s.buffer).stats();
          const [r, , b] = channels.map((c) => c.mean);
          return axis(r > 150 && b < 100 ? 0 : b > 150 && r < 100 ? 1 : 2);
        }),
      );
    },
    embedText: async (q: string) => axis(q.includes("shower") ? 0 : q.includes("pool") ? 1 : q.includes("lingerie") ? 2 : 9),
  };
});

const axis = (n: number) => Array.from({ length: 512 }, (_, i) => (i === n ? 1 : 0));

/** Ask's chat model, scripted: one find_moments call, then an answer. */
const model = vi.hoisted(() => ({ calls: 0 }));
vi.mock("./ollama.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("./ollama.js")>();
  return {
    ...real,
    chatReady: async () => true,
    chat: async () =>
      model.calls++ === 0
        ? { content: "", toolCalls: [{ function: { name: "find_moments", arguments: { query: "in the shower" } } }] }
        : { content: "One shower scene.", toolCalls: [] },
  };
});

let app: FastifyInstance;
let cookie: string;
let libraryId: number;
let rootId: number;
const scratch = path.join(tmpdir(), `visual-test-${process.pid}`);

beforeAll(async () => {
  app = await testApp();
  await mkdir(scratch, { recursive: true });
});
beforeEach(async () => {
  await resetDatabase();
  cookie = await signIn();
  ({ libraryId, rootId } = await makeLibrary());
  process.env.OLLAMA_URL = "http://127.0.0.1:1";
  resetBusyForTest();
  fake.imageCalls = 0;
  fake.onImages = null;
  model.calls = 0;
});
afterEach(() => {
  delete process.env.OLLAMA_URL;
});
afterAll(async () => {
  await rm(APP_DATA_ROOT, { recursive: true, force: true });
  await rm(scratch, { recursive: true, force: true });
});

it("writes into its own data folder, not the shared one", () => {
  expect(SPRITES_DIR.startsWith(APP_DATA_ROOT)).toBe(true);
  expect(APP_DATA_ROOT).toContain("arclight-visual-test-");
});

const get = (url: string, as = cookie) => app.inject({ method: "GET", url, headers: { cookie: as } });

/** A video with a 3-frame sprite already on disk, as if it had been scrubbed. */
async function videoWithSprite(title: string, extra: Partial<typeof mediaItems.$inferInsert> = {}): Promise<number> {
  const id = await makeItem(libraryId, { title, durationSeconds: 30, ...extra });
  const hash = `h${id}`;
  await attachFile(id, rootId, path.join(scratch, `${title}.mp4`), hash);
  await mkdir(SPRITES_DIR, { recursive: true });
  const tile = (r: number, g: number, b: number) =>
    sharp({ create: { width: 160, height: 90, channels: 3, background: { r, g, b } } }).png().toBuffer();
  const sheet = await sharp({ create: { width: 480, height: 90, channels: 3, background: { r: 0, g: 0, b: 0 } } })
    .composite([
      { input: await tile(200, 200, 200), left: 0, top: 0 },
      { input: await tile(200, 200, 200), left: 160, top: 0 },
      { input: await tile(0, 100, 255), left: 320, top: 0 },
    ])
    .jpeg()
    .toBuffer();
  await writeFile(path.join(SPRITES_DIR, cacheFilename(id, hash, "jpg")), sheet);
  await writeFile(
    path.join(SPRITES_DIR, cacheFilename(id, hash, "json")),
    JSON.stringify({ interval: 10, count: 3, columns: 3, tileWidth: 160, tileHeight: 90 }),
  );
  return id;
}

async function photoOnDisk(title: string, albumId: number | null = null): Promise<number> {
  const id = await makePhoto(libraryId, title);
  const file = path.join(scratch, `${title}-${id}.jpg`);
  await sharp({ create: { width: 400, height: 300, channels: 3, background: { r: 20, g: 20, b: 20 } } }).jpeg().toFile(file);
  await attachFile(id, rootId, file, `p${id}`);
  if (albumId !== null) await db.update(mediaItems).set({ albumId }).where(eq(mediaItems.id, id));
  return id;
}

async function makeAlbum(title: string, performerId: number | null = null): Promise<number> {
  const [row] = await db.insert(albums).values({ path: path.join(scratch, title), title, performerId }).returning();
  return row.id;
}

describe("the index", () => {
  it("embeds photos and each video's distinct moments, then has nothing left to do", async () => {
    const photo = await photoOnDisk("Red Set");
    const video = await videoWithSprite("Shower Scene");

    const first = await runImagePass();
    expect(first).toEqual({ photos: 1, videos: 1, stoppedBecause: null });

    expect(await db.select().from(photoEmbeddings)).toHaveLength(1);
    // Tiles 0 and 1 are the same shot: one moment at 5 s, then the pool at 25 s.
    const frames = await db.select().from(videoFrameEmbeddings).where(eq(videoFrameEmbeddings.mediaItemId, video));
    expect(frames.map((f) => f.atSeconds).sort((a, b) => a - b)).toEqual([5, 25]);
    const index = await db.select().from(visualIndex);
    expect(index.map((r) => [r.mediaItemId, r.ok, r.model]).sort()).toEqual(
      [
        [photo, true, IMAGE_MODEL],
        [video, true, IMAGE_MODEL],
      ].sort(),
    );

    fake.imageCalls = 0;
    expect(await runImagePass()).toEqual({ photos: 0, videos: 0, stoppedBecause: null });
    expect(fake.imageCalls).toBe(0);
  });

  it("indexes videos with ThePornDB chapters first: position chapters learn from them", async () => {
    const plain = await videoWithSprite("Plain");
    const chaptered = await videoWithSprite("Chaptered");
    await db.insert(mediaItemMarkers).values({ mediaItemId: chaptered, title: "Missionary", startSeconds: 0, endSeconds: 20 });
    await runImagePass();
    const rows = await db.select().from(visualIndex);
    const when = (id: number) => rows.find((r) => r.mediaItemId === id)!.indexedAt.getTime();
    expect(when(chaptered)).toBeLessThan(when(plain));
  });

  it("waits while a video is playing", async () => {
    await photoOnDisk("Red Set");
    notePlayback();
    expect(await runImagePass()).toEqual({ photos: 0, videos: 0, stoppedBecause: "a video is playing" });
    expect(await db.select().from(visualIndex)).toEqual([]);
  });

  it("stops partway through a video when one starts playing, and reads it again later", async () => {
    const id = await videoWithSprite("Long");
    // More frames than one batch holds; the fake goes by column, so the sheet needn't grow.
    await writeFile(
      path.join(SPRITES_DIR, cacheFilename(id, `h${id}`, "json")),
      JSON.stringify({ interval: 2, count: 15, columns: 3, tileWidth: 160, tileHeight: 90 }),
    );
    fake.onImages = notePlayback;
    expect(await runImagePass()).toEqual({ photos: 0, videos: 0, stoppedBecause: "a video is playing" });
    expect(fake.imageCalls).toBe(1);
    expect(await db.select().from(visualIndex)).toEqual([]);

    fake.onImages = null;
    resetBusyForTest();
    expect(await runImagePass()).toEqual({ photos: 0, videos: 1, stoppedBecause: null });
  });

  it("leaves a video on an unplugged drive to try again later", async () => {
    const id = await makeItem(libraryId, { title: "Offline", durationSeconds: 30 });
    await attachFile(id, rootId, "/nowhere/offline.mp4", "gone");
    expect((await runImagePass()).videos).toBe(0);
    expect(await db.select().from(visualIndex)).toEqual([]);
  });
});

describe("searching", () => {
  it("finds the moment and the photo the words describe", async () => {
    await photoOnDisk("Lace");
    const video = await videoWithSprite("Bathroom");
    await runImagePass();

    const shower = (await get("/api/search/visual?q=in+the+shower")).json();
    expect(shower.photos).toEqual([]);
    expect(shower.moments).toHaveLength(1);
    expect(shower.moments[0]).toMatchObject({
      id: video,
      title: "Bathroom",
      atSeconds: 5,
      frame: { x: 0, y: 0, width: 160, height: 90, url: `/api/media-items/${video}/scrub.jpg?v=h${video}` },
    });

    const pool = (await get("/api/search/visual?q=by+the+pool")).json();
    expect(pool.moments[0]).toMatchObject({ id: video, atSeconds: 25, frame: { x: 320 } });

    const lingerie = (await get("/api/search/visual?q=black+lingerie")).json();
    expect(lingerie.photos.map((p: { title: string }) => p.title)).toEqual(["Lace"]);
  });

  it("narrows by the performer named, and searches only the rest of the words", async () => {
    const riley = await makePerformer("Riley Reid");
    const hers = await makeItem(libraryId, { title: "Hers" });
    const other = await makeItem(libraryId, { title: "Someone Else" });
    await linkPerformer(hers, riley);
    for (const id of [hers, other]) {
      await db.insert(videoFrameEmbeddings).values({ mediaItemId: id, atSeconds: 60, model: IMAGE_MODEL, embedding: axis(0) });
    }
    expect(await splitQuery("show me Riley Reid in the shower")).toEqual({ performerIds: [riley], describe: "in the shower" });

    const both = (await get("/api/search/visual?q=in+the+shower")).json();
    expect(both.moments.map((m: { title: string }) => m.title).sort()).toEqual(["Hers", "Someone Else"]);
    const narrowed = (await get("/api/search/visual?q=riley+reid+in+the+shower")).json();
    expect(narrowed.moments.map((m: { title: string }) => m.title)).toEqual(["Hers"]);
    // A name alone is the ordinary search's job.
    expect((await get("/api/search/visual?q=riley+reid")).json()).toEqual({ photos: [], moments: [] });
  });

  it("narrows photos to the performer's albums", async () => {
    const riley = await makePerformer("Riley Reid");
    const hersAlbum = await makeAlbum("Riley Set", riley);
    const otherAlbum = await makeAlbum("Other Set");
    const hers = await makePhoto(libraryId, "Her Photo");
    const other = await makePhoto(libraryId, "Other Photo");
    await db.update(mediaItems).set({ albumId: hersAlbum }).where(eq(mediaItems.id, hers));
    await db.update(mediaItems).set({ albumId: otherAlbum }).where(eq(mediaItems.id, other));
    for (const id of [hers, other]) {
      await db.insert(photoEmbeddings).values({ mediaItemId: id, model: IMAGE_MODEL, embedding: axis(2) });
    }
    const found = (await get("/api/search/visual?q=riley+reid+lingerie")).json();
    expect(found.photos.map((p: { title: string }) => p.title)).toEqual(["Her Photo"]);
  });

  it("never shows what the profile can't see", async () => {
    const inbox = await makeItem(libraryId, { title: "Not Approved", triagedAt: null });
    await db.insert(videoFrameEmbeddings).values({ mediaItemId: inbox, atSeconds: 5, model: IMAGE_MODEL, embedding: axis(0) });
    expect((await get("/api/search/visual?q=shower")).json().moments).toEqual([]);

    const visible = await makeItem(libraryId, { title: "Approved" });
    await db.insert(videoFrameEmbeddings).values({ mediaItemId: visible, atSeconds: 5, model: IMAGE_MODEL, embedding: axis(0) });
    const { userId } = await testAccount();
    const [decoy] = await db.insert(profiles).values({ userId, name: "decoy", isDecoy: true }).returning();
    const decoyCookie = await sessionCookie(userId, decoy.id);
    expect((await get("/api/search/visual?q=shower", decoyCookie)).json()).toEqual({ photos: [], moments: [] });
    expect((await get("/api/ai/status", decoyCookie)).json().visual).toBe(false);
  });

  it("is off without local AI", async () => {
    const video = await makeItem(libraryId, { title: "Any" });
    await db.insert(videoFrameEmbeddings).values({ mediaItemId: video, atSeconds: 5, model: IMAGE_MODEL, embedding: axis(0) });
    delete process.env.OLLAMA_URL;
    expect((await get("/api/search/visual?q=shower")).json()).toEqual({ photos: [], moments: [] });
    expect((await get("/api/ai/status")).json().visual).toBe(false);
  });
});

describe("similar photos", () => {
  it("finds look-alikes in other albums, not the photo's own", async () => {
    const a = await makeAlbum("Album A");
    const b = await makeAlbum("Album B");
    const seed = await makePhoto(libraryId, "Seed");
    const sameAlbum = await makePhoto(libraryId, "Same Album");
    const elsewhere = await makePhoto(libraryId, "Elsewhere");
    const different = await makePhoto(libraryId, "Different");
    await db.update(mediaItems).set({ albumId: a }).where(eq(mediaItems.id, seed));
    await db.update(mediaItems).set({ albumId: a }).where(eq(mediaItems.id, sameAlbum));
    await db.update(mediaItems).set({ albumId: b }).where(eq(mediaItems.id, elsewhere));
    await db.update(mediaItems).set({ albumId: b }).where(eq(mediaItems.id, different));
    for (const [id, n] of [[seed, 2], [sameAlbum, 2], [elsewhere, 2], [different, 7]] as const) {
      await db.insert(photoEmbeddings).values({ mediaItemId: id, model: IMAGE_MODEL, embedding: axis(n) });
    }
    const found = (await get(`/api/photos/${seed}/similar`)).json().photos.map((p: { title: string }) => p.title);
    expect(found[0]).toBe("Elsewhere");
    expect(found).not.toContain("Same Album");
    expect(found).not.toContain("Seed");
  });
});

describe("in Ask", () => {
  it("find_moments returns the moments and photos for the answer's rows", async () => {
    await photoOnDisk("Lace");
    const video = await videoWithSprite("Bathroom");
    await runImagePass();
    const { ownerProfileId } = await testAccount();
    const ctx = { app, cookie, profileId: ownerProfileId, isOwner: true, today: "2026-12-22" };
    const out = await runTool(ctx, "find_moments", { query: "in the shower" });
    expect(out.visual).toEqual({ photos: [], moments: [{ id: video, at: 5 }] });
    expect(JSON.stringify(out.result)).toContain("0:05");
  });
});

describe("Ask answers with moments", () => {
  it("shows them under the answer and again when the chat is reopened", async () => {
    const video = await videoWithSprite("Bathroom");
    await runImagePass();
    const res = await app.inject({ method: "POST", url: "/api/ai/ask", headers: { cookie }, payload: { message: "shower scenes" } });
    const body = res.json();
    expect(body.message.text).toBe("One shower scene.");
    expect(body.message.moments).toEqual([
      expect.objectContaining({ id: video, title: "Bathroom", atSeconds: 5, frame: expect.objectContaining({ x: 0 }) }),
    ]);

    const thread = (await get(`/api/ai/chats/${body.chatId}`)).json();
    expect(thread.messages[1].moments).toEqual([expect.objectContaining({ id: video, atSeconds: 5 })]);
    // Sent back to the inbox since: it drops out of the reopened answer.
    await db.update(mediaItems).set({ triagedAt: null }).where(eq(mediaItems.id, video));
    expect((await get(`/api/ai/chats/${body.chatId}`)).json().messages[1].moments).toEqual([]);
  });
});

/** A real 20-second video: ten red seconds (the shower), then ten blue (the pool). */
async function redThenBlue(title: string): Promise<number> {
  const file = path.join(scratch, `${title}.mp4`);
  await promisify(execFile)("ffmpeg", [
    "-loglevel", "error", "-y",
    "-f", "lavfi", "-i", "color=red:s=160x90:r=5:d=10",
    "-f", "lavfi", "-i", "color=blue:s=160x90:r=5:d=10",
    "-filter_complex", "[0][1]concat=n=2", "-pix_fmt", "yuv420p", file,
  ]);
  const id = await makeItem(libraryId, { title, durationSeconds: 20 });
  await attachFile(id, rootId, file, `real${id}`);
  return id;
}

const frameAt = (mediaItemId: number, atSeconds: number, n: number) =>
  db.insert(videoFrameEmbeddings).values({ mediaItemId, atSeconds, model: IMAGE_MODEL, embedding: axis(n) });

describe("more like this moment", () => {
  const titles = (res: { json: () => { moments: { title: string }[] } }) => res.json().moments.map((m) => m.title);

  it("goes by the exact frame on screen, one moment per other video", async () => {
    const source = await redThenBlue("Source");
    const showers = await makeItem(libraryId, { title: "Showers" });
    const pool = await makeItem(libraryId, { title: "Pool" });
    await frameAt(source, 5, 0);
    await frameAt(showers, 30, 0);
    await frameAt(showers, 60, 0);
    await frameAt(pool, 90, 1);

    const red = await get(`/api/media-items/${source}/similar-moments?t=3`);
    expect(red.json().reason).toBeNull();
    expect(titles(red)).toEqual(["Showers", "Pool"]);
    const blue = await get(`/api/media-items/${source}/similar-moments?t=15.8`);
    expect(blue.json().moments[0]).toMatchObject({ id: pool, atSeconds: 90 });
  });

  it("narrows to one muse", async () => {
    const source = await makeItem(libraryId, { title: "Source" });
    const hers = await makeItem(libraryId, { title: "Hers" });
    const other = await makeItem(libraryId, { title: "Other" });
    const riley = await makePerformer("Riley Reid");
    await linkPerformer(hers, riley);
    for (const id of [source, hers, other]) await frameAt(id, 10, 0);
    const res = await get(`/api/media-items/${source}/similar-moments?t=10&performerId=${riley}`);
    expect(titles(res)).toEqual(["Hers"]);
    expect(res.json().moments[0].performers).toEqual([{ id: riley, name: "Riley Reid" }]);
  });

  it("uses the nearest indexed frame when the drive is unplugged, and says when there is none", async () => {
    const source = await makeItem(libraryId, { title: "Away", durationSeconds: 100 });
    await attachFile(source, rootId, "/nowhere/away.mp4", "away");
    expect((await get(`/api/media-items/${source}/similar-moments?t=50`)).json()).toEqual({ moments: [], reason: "notIndexed" });
    const pool = await makeItem(libraryId, { title: "Pool" });
    await frameAt(source, 5, 0);
    await frameAt(source, 55, 1);
    await frameAt(pool, 7, 1);
    expect((await get(`/api/media-items/${source}/similar-moments?t=50`)).json().moments[0]).toMatchObject({ id: pool, similarity: 1 });
  });

  it("passes over a part this profile cut, for the video's next best, and nobody else's cuts", async () => {
    const source = await makeItem(libraryId, { title: "Source" });
    const other = await makeItem(libraryId, { title: "Other" });
    await frameAt(source, 10, 0);
    await frameAt(other, 30, 0);
    await frameAt(other, 90, 1);
    const [owner] = await db.select({ id: profiles.id, userId: profiles.userId }).from(profiles);
    const [guest] = await db.insert(profiles).values({ name: "Guest", userId: owner.userId }).returning();
    const at = async () =>
      (await get(`/api/media-items/${source}/similar-moments?t=10`)).json().moments.map((m: { atSeconds: number }) => m.atSeconds);
    await db.insert(profileCuts).values({ profileId: guest.id, mediaItemId: other, startSeconds: 20, endSeconds: 40 });
    expect(await at()).toEqual([30]);
    await db.insert(profileCuts).values({ profileId: owner.id, mediaItemId: other, startSeconds: 20, endSeconds: 40 });
    expect(await at()).toEqual([90]);
    await db.insert(profileCuts).values({ profileId: owner.id, mediaItemId: other, startSeconds: 85, endSeconds: 95 });
    expect(await at()).toEqual([]);
  });

  it("neither starts from nor finds a video this profile can't see", async () => {
    const hidden = await makeItem(libraryId, { title: "Inbox", triagedAt: null });
    const source = await makeItem(libraryId, { title: "Source" });
    await frameAt(hidden, 5, 0);
    await frameAt(source, 5, 0);
    expect((await get(`/api/media-items/${hidden}/similar-moments?t=5`)).statusCode).toBe(404);
    expect((await get(`/api/media-items/${hidden}/matching-photos?t=5`)).statusCode).toBe(404);
    expect((await get(`/api/media-items/${source}/similar-moments?t=5`)).json()).toEqual({ moments: [], reason: "nothing" });
    expect((await get(`/api/media-items/${source}/similar-moments?t=x`)).statusCode).toBe(400);
  });
});

describe("photo to moment", () => {
  async function inAlbum(albumId: number, ...ids: number[]) {
    for (const id of ids) await db.update(mediaItems).set({ albumId }).where(eq(mediaItems.id, id));
  }
  const photoOf = async (title: string, n: number) => {
    const id = await makePhoto(libraryId, title);
    await db.insert(photoEmbeddings).values({ mediaItemId: id, model: IMAGE_MODEL, embedding: axis(n) });
    return id;
  };

  it("finds the second of the photo's own video, among two, and says how sure it is", async () => {
    const album = await makeAlbum("Set");
    const first = await makeItem(libraryId, { title: "First" });
    const second = await makeItem(libraryId, { title: "Second" });
    const elsewhere = await makeItem(libraryId, { title: "Elsewhere" });
    const photo = await photoOf("Pool photo", 1);
    const odd = await photoOf("Unlike anything", 9);
    await inAlbum(album, first, second, photo, odd);
    await frameAt(first, 5, 0);
    await frameAt(second, 40, 1);
    await frameAt(elsewhere, 8, 1);
    expect((await get(`/api/photos/${photo}/moment?check=1`)).json()).toEqual({ available: true });
    expect((await get(`/api/photos/${photo}/moment`)).json().moment).toEqual({ id: second, atSeconds: 40, same: true });
    expect((await get(`/api/photos/${odd}/moment`)).json().moment.same).toBe(false);
  });

  it("looks around the closest indexed frame for a better one", async () => {
    const album = await makeAlbum("Set");
    const video = await redThenBlue("Shoot");
    const photo = await photoOf("Pool photo", 1);
    await inAlbum(album, video, photo);
    // Indexed only in the red half; the blue starts at ten seconds.
    await frameAt(video, 9, 0);
    const { moment } = (await get(`/api/photos/${photo}/moment`)).json();
    expect(moment.id).toBe(video);
    expect(moment.atSeconds).toBeGreaterThanOrEqual(10);
    expect(moment.same).toBe(true);
  });

  it("never lands in a part this profile cut", async () => {
    const album = await makeAlbum("Set");
    const video = await redThenBlue("Cut shoot");
    const photo = await photoOf("Pool photo", 1);
    await inAlbum(album, video, photo);
    await frameAt(video, 9, 0);
    await frameAt(video, 15, 1);
    const [owner] = await db.select({ id: profiles.id }).from(profiles);
    await db.insert(profileCuts).values({ profileId: owner.id, mediaItemId: video, startSeconds: 10, endSeconds: 20 });
    expect((await get(`/api/photos/${photo}/moment`)).json().moment).toEqual({ id: video, atSeconds: 9, same: false });
    await db.insert(profileCuts).values({ profileId: owner.id, mediaItemId: video, startSeconds: 0, endSeconds: 10 });
    expect((await get(`/api/photos/${photo}/moment`)).json()).toEqual({ available: true, moment: null, reason: "nothing" });
  });

  it("says why there is nothing", async () => {
    const alone = await photoOf("Alone", 1);
    expect((await get(`/api/photos/${alone}/moment?check=1`)).json()).toEqual({ available: false });
    const album = await makeAlbum("Set");
    const video = await makeItem(libraryId, { title: "Hidden", triagedAt: null });
    await inAlbum(album, alone, video);
    expect((await get(`/api/photos/${alone}/moment`)).json()).toMatchObject({ available: false, moment: null });
    await db.update(mediaItems).set({ triagedAt: new Date() }).where(eq(mediaItems.id, video));
    expect((await get(`/api/photos/${alone}/moment`)).json()).toEqual({ available: true, moment: null, reason: "notIndexed" });
  });

  it("finds the video's own photos for a second of it", async () => {
    const album = await makeAlbum("Set");
    const video = await makeItem(libraryId, { title: "Scene" });
    const shower = await photoOf("Shower", 0);
    const pool = await photoOf("Pool", 1);
    const stranger = await photoOf("Stranger", 1);
    await frameAt(video, 10, 1);
    expect((await get(`/api/media-items/${video}/matching-photos?t=10`)).json()).toEqual({ photos: [], reason: "noPhotos" });
    await inAlbum(album, video, shower, pool);
    const ids = (await get(`/api/media-items/${video}/matching-photos?t=10`)).json().photos.map((p: { id: number }) => p.id);
    expect(ids).toEqual([pool, shower]);
    expect(ids).not.toContain(stranger);
  });
});
