// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { resetDatabase, signIn, signInOtherProfile, testApp } from "../test/harness.js";
import { attachFile, makeItem, makeLibrary, ownerProfileId } from "../test/fixtures.js";
import { db } from "../db/client.js";
import { playbackStates } from "../db/schema.js";
import { buildTree, folderSegments, type DiskFolder } from "./disk.js";

let app: FastifyInstance;
let cookie: string;
let libraryId: number;
let rootId: number;

const get = async (url: string, as = cookie) => app.inject({ method: "GET", url, headers: { cookie: as } });

async function video(path: string, extra: Parameters<typeof makeItem>[1] = {}, size = 1000): Promise<number> {
  const id = await makeItem(libraryId, { title: path.split("/").pop()!, ...extra });
  await attachFile(id, rootId, path, null, size);
  return id;
}

const find = (folder: DiskFolder, path: string): DiskFolder | undefined =>
  folder.path === path ? folder : folder.folders.map((f) => find(f, path)).find(Boolean);

beforeAll(async () => {
  app = await testApp();
});
beforeEach(async () => {
  await resetDatabase();
  cookie = await signIn();
  ({ libraryId, rootId } = await makeLibrary());
});

describe("building the tree", () => {
  it("reads a file's folders from its path under the scan folder", () => {
    expect(folderSegments("/media", "/media/a/b/c.mp4")).toEqual(["a", "b"]);
    expect(folderSegments("/media/", "/media/c.mp4")).toEqual([]);
    expect(folderSegments("/media", "/mediaX/c.mp4")).toBeNull();
  });

  it("rolls totals up and sorts numbers in order", () => {
    const [root] = buildTree([{ id: 1, path: "/media" }], [
      { rootId: 1, rootPath: "/media", path: "/media/Part 10/a.mp4", sizeBytes: 5, watched: true },
      { rootId: 1, rootPath: "/media", path: "/media/Part 2/b.mp4", sizeBytes: 7, watched: false },
      { rootId: 1, rootPath: "/media", path: "/media/Part 2/deep/c.mp4", sizeBytes: 1, watched: false },
      { rootId: 1, rootPath: "/media", path: "/media/top.mp4", sizeBytes: 2, watched: false },
    ]);
    expect(root).toMatchObject({ name: "media", files: 4, bytes: 15, watched: 1 });
    expect(root.folders.map((f) => f.name)).toEqual(["Part 2", "Part 10"]);
    expect(find(root, "Part 2")).toMatchObject({ files: 2, bytes: 8 });
    expect(find(root, "Part 2/deep")).toMatchObject({ files: 1, folders: [] });
  });
});

describe("GET /api/disk/tree", () => {
  it("shows the folders, with counts, size and what you've watched", async () => {
    const seen = await video("/media/Studio A/2024/one.mp4", {}, 300);
    await video("/media/Studio A/two.mp4", {}, 200);
    await video("/media/loose.mp4", {}, 100);
    await db.insert(playbackStates).values({ profileId: await ownerProfileId(), mediaItemId: seen, completedAt: new Date() });

    const res = await get("/api/disk/tree");
    expect(res.statusCode).toBe(200);
    const [root] = res.json().roots as (DiskFolder & { id: number; fullPath: string })[];
    expect(root).toMatchObject({ id: rootId, fullPath: "/media", files: 3, bytes: 600, watched: 1 });
    expect(find(root, "Studio A")).toMatchObject({ files: 2, bytes: 500, watched: 1 });
    expect(find(root, "Studio A/2024")).toMatchObject({ files: 1 });
  });

  it("leaves out vault, missing and inbox videos, and folders holding only those", async () => {
    await video("/media/Shown/a.mp4");
    await video("/media/Vault/a.mp4", { hiddenAt: new Date() });
    await video("/media/Gone/a.mp4", { missingSince: new Date() });
    await video("/media/Inbox/a.mp4", { triagedAt: null });

    const [root] = (await get("/api/disk/tree")).json().roots as DiskFolder[];
    expect(root.folders.map((f) => f.name)).toEqual(["Shown"]);
    expect(root.files).toBe(1);
  });

  it("lists an empty scan folder", async () => {
    const [root] = (await get("/api/disk/tree")).json().roots as DiskFolder[];
    expect(root).toMatchObject({ files: 0, folders: [] });
  });

  it("is the owner's alone", async () => {
    const guest = await signInOtherProfile();
    expect((await get("/api/disk/tree", guest.cookie)).statusCode).toBe(403);
    expect((await get(`/api/disk/files?root=${rootId}`, guest.cookie)).statusCode).toBe(403);
  });
});

describe("GET /api/disk/files", () => {
  it("lists only the videos directly in the folder", async () => {
    const top = await video("/media/top.mp4");
    const inside = await video("/media/Studio A/b clip.mp4");
    await video("/media/Studio A/deeper/c.mp4");

    const atRoot = (await get(`/api/disk/files?root=${rootId}`)).json();
    expect(atRoot.files.map((f: { id: number }) => f.id)).toEqual([top]);

    const res = (await get(`/api/disk/files?root=${rootId}&path=${encodeURIComponent("Studio A")}`)).json();
    expect(res.files).toEqual([expect.objectContaining({ id: inside, name: "b clip.mp4", sizeBytes: 1000, watched: false })]);
  });

  it("treats % and _ in folder names literally", async () => {
    await video("/media/100%/a.mp4");
    await video("/media/100x/b.mp4");
    const res = (await get(`/api/disk/files?root=${rootId}&path=${encodeURIComponent("100%")}`)).json();
    expect(res.files.map((f: { name: string }) => f.name)).toEqual(["a.mp4"]);
  });

  it("hides vault videos", async () => {
    await video("/media/a.mp4", { hiddenAt: new Date() });
    expect((await get(`/api/disk/files?root=${rootId}`)).json().files).toEqual([]);
  });

  it("rejects a bad root or a path that climbs out", async () => {
    expect((await get("/api/disk/files?root=abc")).statusCode).toBe(400);
    expect((await get(`/api/disk/files?root=${rootId}&path=../etc`)).statusCode).toBe(400);
    expect((await get("/api/disk/files?root=99999")).statusCode).toBe(404);
  });
});
