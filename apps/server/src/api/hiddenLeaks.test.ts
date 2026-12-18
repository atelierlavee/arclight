// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { resetDatabase, signIn, testApp } from "../test/harness.js";
import { attachFile, makeItem, makeLibraryAt, ownerProfileId } from "../test/fixtures.js";
import { db } from "../db/client.js";
import { mediaItems, profileSettings } from "../db/schema.js";
import { hashPassword } from "../auth/passwords.js";
import { signCastToken } from "../auth/castTokens.js";
import { ITEM_THUMBNAILS_DIR } from "../media/cache.js";

/**
 * What the library serves and how: cache headers on generated images, cast
 * links, the privacy gate on destructive routes, and folder file counts.
 *
 * This file used to be mostly about vault items leaking; the vault is gone,
 * and what a decoy sign-in may see is covered by api/decoy.test.ts.
 */

let app: FastifyInstance;
let cookie: string;

// The thumbnail tests write into the shared APP_DATA_DIR; left behind, they
// skew the upload byte counts other test files assert on.
afterAll(async () => {
  const names = await readdir(ITEM_THUMBNAILS_DIR).catch(() => [] as string[]);
  await Promise.all(
    names
      .filter((name) => name.startsWith("hidden-leaks-"))
      .map((name) => rm(path.join(ITEM_THUMBNAILS_DIR, name), { force: true })),
  );
});
let libraryId: number;
let rootId: number;
let dir: string;

beforeAll(async () => {
  app = await testApp();
});
beforeEach(async () => {
  await resetDatabase();
  cookie = await signIn();
  dir = await mkdtemp(path.join(tmpdir(), "hidden-leaks-"));
  ({ libraryId, rootId } = await makeLibraryAt(dir));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const get = (url: string, headers: Record<string, string> = {}) =>
  app.inject({ method: "GET", url, headers: { cookie, ...headers } });
const send = (method: "POST" | "PUT" | "DELETE", url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { cookie }, payload: payload as object });

describe("an item by id", () => {
  it("a visible thumbnail is cached privately, never publicly", async () => {
    const id = await makeItem(libraryId, { title: "Shown" });
    await attachFile(id, rootId, path.join(dir, "shown.mp4"));
    await mkdir(ITEM_THUMBNAILS_DIR, { recursive: true });
    const name = `hidden-leaks-visible-${id}.jpg`;
    await writeFile(path.join(ITEM_THUMBNAILS_DIR, name), "jpeg");
    await db.update(mediaItems).set({ thumbnailFile: name }).where(eq(mediaItems.id, id));

    const res = await get(`/api/media-items/${id}/thumbnail`);
    expect(res.headers["cache-control"]).toBe("private, max-age=31536000, immutable");
  });

  it("a cast token streams without a session", async () => {
    const id = await makeItem(libraryId, { title: "Shown" });
    const file = path.join(dir, "shown.mp4");
    await writeFile(file, "0123456789");
    await attachFile(id, rootId, file);
    const cast = await get(`/api/media-items/${id}/cast`);
    expect(cast.statusCode).toBe(200);

    const res = await app.inject({ url: `/api/stream/${id}?cast=${signCastToken(id)}` });
    expect([200, 206]).toContain(res.statusCode);
  });
});

describe("destructive routes need the privacy credential", () => {
  beforeEach(async () => {
    await db.insert(profileSettings).values({
      profileId: await ownerProfileId(),
      key: "privacy",
      value: { passwordHash: await hashPassword("correct horse") },
    });
  });

  it("cleanup and a data-deleting folder removal are refused while locked", async () => {
    expect((await send("POST", "/api/library/cleanup")).statusCode).toBe(403);
    const res = await send("DELETE", `/api/library/roots/${rootId}?deleteData=true`);
    expect(res.statusCode).toBe(403);
    expect((await get("/api/library/roots")).json().roots).toHaveLength(1);
  });
});

describe("GET /api/library/roots file counts", () => {
  it("treats % and _ in a folder name literally", async () => {
    const pct = path.join(dir, "100%");
    const { rootId: pctRoot } = await makeLibraryAt(pct);
    // Under the "100%" root by LIKE's reading ("100" then anything), not by path.
    const a = await makeItem(libraryId);
    await attachFile(a, rootId, path.join(dir, "100abc", "x.mp4"));
    const b = await makeItem(libraryId);
    await attachFile(b, pctRoot, path.join(pct, "y.mp4"));

    const roots = (await get("/api/library/roots")).json().roots as { id: number; files: number }[];
    expect(roots.find((r) => r.id === pctRoot)?.files).toBe(1);
    expect(roots.find((r) => r.id === rootId)?.files).toBe(2);
  });
});
