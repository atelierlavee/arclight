// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { resetDatabase, signIn, testApp } from "../test/harness.js";
import { attachFile, linkPerformer, makeItem, makeLibrary, makePerformer, makePhoto } from "../test/fixtures.js";
import { db } from "../db/client.js";
import { albums, mediaItems } from "../db/schema.js";

let app: FastifyInstance;
let cookie: string;
let libraryId: number;
let rootId: number;

beforeAll(async () => {
  app = await testApp();
});
beforeEach(async () => {
  await resetDatabase();
  cookie = await signIn();
  ({ libraryId, rootId } = await makeLibrary());
});

const get = (url: string) => app.inject({ method: "GET", url, headers: { cookie } });
const favourite = (id: number, isFavorite = true) =>
  app.inject({ method: "PATCH", url: `/api/media-items/${id}`, headers: { cookie }, payload: { isFavorite } });

/** An album folder with a video and two photos in it. */
async function scene(name: string, { performerId, missingVideo = false }: { performerId?: number; missingVideo?: boolean } = {}) {
  const [album] = await db.insert(albums).values({ path: `/lib/${name}`, title: name }).returning();
  const video = await makeItem(libraryId, { title: `${name} video`, albumId: album.id, missingSince: missingVideo ? new Date() : undefined });
  await attachFile(video, rootId, `/lib/${name}/video.mp4`);
  if (performerId) await linkPerformer(video, performerId);
  const photos: number[] = [];
  for (const n of [1, 2]) {
    const photo = await makePhoto(libraryId, `${name} ${n}`);
    await db.update(mediaItems).set({ albumId: album.id }).where(eq(mediaItems.id, photo));
    await attachFile(photo, rootId, `/lib/${name}/0${n}.jpg`);
    photos.push(photo);
  }
  return { albumId: album.id, video, photos };
}

describe("GET /api/stills", () => {
  it("lists favourite photos with their album, and nothing else", async () => {
    const { albumId, photos } = await scene("Beach");
    await favourite(photos[1]);
    const res = await get("/api/stills");
    expect(res.statusCode).toBe(200);
    expect(res.json().photos).toEqual([
      expect.objectContaining({ id: photos[1], albumId, albumTitle: "Beach", isFavorite: true }),
    ]);
  });

  it("drops a photo once unfavourited", async () => {
    const { photos } = await scene("Beach");
    await favourite(photos[0]);
    await favourite(photos[0], false);
    expect((await get("/api/stills")).json().photos).toEqual([]);
  });

  it("leaves out a missing photo", async () => {
    const { photos } = await scene("Beach");
    await favourite(photos[0]);
    await favourite(photos[1]);
    await db.update(mediaItems).set({ missingSince: new Date() }).where(eq(mediaItems.id, photos[0]));
    expect((await get("/api/stills")).json().photos.map((p: { id: number }) => p.id)).toEqual([photos[1]]);
  });
});

describe("GET /api/performers/:id/photos", () => {
  it("finds photos through the cast of the album's video", async () => {
    const pat = await makePerformer("Pat");
    const { photos } = await scene("Beach", { performerId: pat });
    await scene("Other");
    const res = await get(`/api/performers/${pat}/photos`);
    expect(res.json().photos.map((p: { id: number }) => p.id)).toEqual(photos);
  });

  it("finds photos from an album credited to them by folder", async () => {
    const pat = await makePerformer("Pat");
    const { albumId, photos } = await scene("Studio shoot");
    await db.update(albums).set({ performerId: pat }).where(eq(albums.id, albumId));
    expect((await get(`/api/performers/${pat}/photos`)).json().photos).toHaveLength(photos.length);
  });

  it("doesn't borrow the cast of a missing video", async () => {
    const pat = await makePerformer("Pat");
    await scene("Secret", { performerId: pat, missingVideo: true });
    expect((await get(`/api/performers/${pat}/photos`)).json().photos).toEqual([]);
  });

  it("404s a bad id", async () => {
    expect((await get("/api/performers/abc/photos")).statusCode).toBe(404);
  });
});

describe("album photos carry the favourite flag", () => {
  it("marks favourited photos", async () => {
    const { albumId, photos } = await scene("Beach");
    await favourite(photos[0]);
    const listed = (await get(`/api/albums/${albumId}`)).json().photos;
    expect(listed.find((p: { id: number }) => p.id === photos[0]).isFavorite).toBe(true);
    expect(listed.find((p: { id: number }) => p.id === photos[1]).isFavorite).toBe(false);
  });
});
