// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { resetDatabase, signIn, signInOtherProfile, testApp } from "../test/harness.js";
import { makeItem, makeLibrary } from "../test/fixtures.js";
import { db } from "../db/client.js";
import { mediaItems } from "../db/schema.js";
import { deleteItemThumbnail } from "../media/itemThumbnails.js";

/**
 * Setting a video's thumbnail from its StashDB scene. StashDB itself is
 * faked: the test stands in for fetch, so nothing here goes online.
 */

const SCENE_ID = "0f6a3c1e-1234-4abc-9def-0123456789ab";
const COVER_URL = "https://stashdb.org/images/cover";

let app: FastifyInstance;
let cookie: string;
let itemId: number;
let libraryId: number;
let png: Buffer;
const requested: string[] = [];

beforeAll(async () => {
  app = await testApp();
  png = await sharp({ create: { width: 64, height: 36, channels: 3, background: "#336699" } }).png().toBuffer();
});

beforeEach(async () => {
  await resetDatabase();
  cookie = await signIn();
  ({ libraryId } = await makeLibrary());
  itemId = await makeItem(libraryId, { title: "Main Event" });
  requested.length = 0;
  process.env.STASHDB_API_KEY = "test-key";
  fakeStashDb({ image: png, contentType: "image/png" });
});

afterEach(async () => {
  vi.unstubAllGlobals();
  delete process.env.STASHDB_API_KEY;
  const [row] = await db.select().from(mediaItems).where(eq(mediaItems.id, itemId));
  await deleteItemThumbnail(row?.thumbnailFile ?? null);
});

function fakeStashDb({ image, contentType }: { image: Buffer; contentType: string }) {
  vi.stubGlobal("fetch", async (input: string | URL) => {
    const url = String(input);
    requested.push(url);
    if (url === "https://stashdb.org/graphql") {
      return Response.json({
        data: { findScene: { images: [{ url: COVER_URL, width: 1920, height: 1080 }] } },
      });
    }
    if (url === COVER_URL) {
      return new Response(new Uint8Array(image), { headers: { "content-type": contentType } });
    }
    return new Response("not found", { status: 404 });
  });
}

const setCover = (sceneId: unknown, as = cookie, id = itemId) =>
  app.inject({
    method: "POST",
    url: `/api/media-items/${id}/thumbnail/stashdb`,
    headers: { cookie: as },
    payload: { sceneId },
  });

const thumbnailFile = async () =>
  (await db.select().from(mediaItems).where(eq(mediaItems.id, itemId)))[0].thumbnailFile;

describe("POST /api/media-items/:id/thumbnail/stashdb", () => {
  it("downloads the scene's cover and makes it the thumbnail", async () => {
    const res = await setCover(SCENE_ID);
    expect(res.statusCode).toBe(200);
    const file = await thumbnailFile();
    expect(file).toBe(res.json().thumbnailFile);
    expect(requested).toEqual(["https://stashdb.org/graphql", COVER_URL]);
  });

  it("replaces an earlier custom thumbnail", async () => {
    const first = (await setCover(SCENE_ID)).json().thumbnailFile;
    const second = (await setCover(SCENE_ID)).json().thumbnailFile;
    expect(second).not.toBe(first);
    expect(await thumbnailFile()).toBe(second);
  });

  it("refuses anything but a scene id, before asking StashDB", async () => {
    for (const bad of ["https://evil.example/x.jpg", "", 42, null]) {
      expect((await setCover(bad)).statusCode).toBe(400);
    }
    expect(requested).toEqual([]);
  });

  it("keeps the old thumbnail when StashDB sends something that isn't an image", async () => {
    fakeStashDb({ image: Buffer.from("<html>"), contentType: "text/html" });
    expect((await setCover(SCENE_ID)).statusCode).toBe(502);
    fakeStashDb({ image: Buffer.from("not really a png"), contentType: "image/png" });
    expect((await setCover(SCENE_ID)).statusCode).toBe(502);
    expect(await thumbnailFile()).toBeNull();
  });

  it("says so when no key is set", async () => {
    delete process.env.STASHDB_API_KEY;
    expect((await setCover(SCENE_ID)).statusCode).toBe(400);
    expect(requested).toEqual([]);
  });

  it("is the owner's alone", async () => {
    const { cookie: guest } = await signInOtherProfile("guest");
    expect((await setCover(SCENE_ID, guest)).statusCode).toBe(403);
  });

  it("answers 404 for a hidden video", async () => {
    const hidden = await makeItem(libraryId, { title: "Hidden", hiddenAt: new Date() });
    expect((await setCover(SCENE_ID, cookie, hidden)).statusCode).toBe(404);
  });
});
