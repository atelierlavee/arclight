// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { resetDatabase, signIn, signInOtherProfile, testApp } from "../test/harness.js";
import { attachFile, makeItem, makeLibrary, makePerformer, makePhoto, ownerProfileId } from "../test/fixtures.js";
import { db } from "../db/client.js";
import { albums, playbackStates } from "../db/schema.js";
import { buildTree, folderSegments, newSince, suggestFolder, type DiskFolder } from "./disk.js";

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
    const [root] = buildTree(
      [{ id: 1, path: "/media" }],
      [
        {
          rootId: 1,
          rootPath: "/media",
          path: "/media/Part 10/a.mp4",
          sizeBytes: 5,
          watched: true,
          isVideo: true,
          itemId: 1,
          thumbnailFile: null,
        },
        {
          rootId: 1,
          rootPath: "/media",
          path: "/media/Part 2/b.mp4",
          sizeBytes: 7,
          watched: false,
          isVideo: true,
          itemId: 1,
          thumbnailFile: null,
        },
        {
          rootId: 1,
          rootPath: "/media",
          path: "/media/Part 2/deep/c.mp4",
          sizeBytes: 1,
          watched: false,
          isVideo: false,
          itemId: 1,
          thumbnailFile: null,
        },
        {
          rootId: 1,
          rootPath: "/media",
          path: "/media/top.mp4",
          sizeBytes: 2,
          watched: false,
          isVideo: true,
          itemId: 1,
          thumbnailFile: null,
        },
      ],
    );
    expect(root).toMatchObject({ name: "media", files: 3, photos: 1, bytes: 15, watched: 1 });
    expect(root.folders.map((f) => f.name)).toEqual(["Part 2", "Part 10"]);
    expect(find(root, "Part 2")).toMatchObject({ files: 1, photos: 1, bytes: 8 });
    expect(find(root, "Part 2/deep")).toMatchObject({ files: 0, photos: 1, folders: [] });
  });

  it("picks covers at random, videos over photos, and loose covers from the folder's own files", () => {
    const row = (path: string, itemId: number, isVideo = true) => ({
      rootId: 1,
      rootPath: "/media",
      path,
      sizeBytes: 1,
      watched: false,
      isVideo,
      itemId,
      thumbnailFile: null,
    });
    // Videos first, as the query returns them.
    const files = [
      row("/media/A/one.mp4", 1),
      row("/media/A/two.mp4", 2),
      row("/media/top.mp4", 3),
      row("/media/A/pic.jpg", 4, false),
    ];
    const tree = (random: () => number) => buildTree([{ id: 1, path: "/media" }], files, random)[0];
    // Always replacing: the last candidate wins. Never replacing: the first.
    const last = tree(() => 0);
    const first = tree(() => 0.999);
    expect([find(last, "A")?.cover?.id, find(first, "A")?.cover?.id]).toEqual([2, 1]);
    expect(last.cover?.id).toBe(3);
    // The photo never takes over from a video.
    expect(find(last, "A")?.cover?.id).not.toBe(4);
    // At the top, only top.mp4 sits directly in the scan folder.
    expect([last.looseCover?.id, first.looseCover?.id]).toEqual([3, 3]);
  });
});

describe("GET /api/disk/tree", () => {
  it("shows the folders, with counts, size and what you've watched", async () => {
    const seen = await video("/media/Studio A/2024/one.mp4", {}, 300);
    await video("/media/Studio A/two.mp4", {}, 200);
    await video("/media/loose.mp4", {}, 100);
    await db
      .insert(playbackStates)
      .values({ profileId: await ownerProfileId(), mediaItemId: seen, completedAt: new Date() });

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

describe("photos", () => {
  async function photo(path: string, size = 10): Promise<number> {
    const id = await makePhoto(libraryId, path.split("/").pop()!);
    await attachFile(id, rootId, path, null, size);
    return id;
  }

  it("counts photos apart from videos, and both in the size", async () => {
    for (let i = 0; i < 3; i++) await photo(`/media/Shoot/p${i}.jpg`);
    const clip = await video("/media/Shoot/clip.mp4", {}, 1000);
    await photo("/media/Stills/only.jpg");
    const [root] = (await get("/api/disk/tree")).json().roots as DiskFolder[];
    // A video is the face of a folder that has one, even listed after its photos.
    expect(find(root, "Shoot")?.cover?.id).toBe(clip);
    expect(find(root, "Stills")?.cover).not.toBeNull();
    expect(root.cover?.id).toBe(clip);
    // Nothing sits directly in the scan folder, so its loose files have no face.
    expect(root.looseCover).toBeNull();
    expect(find(root, "Shoot")?.looseCover?.id).toBe(clip);
    expect(find(root, "Shoot")).toMatchObject({ files: 1, photos: 3, bytes: 1030, photoBytes: 30 });
  });

  it("lists only videos as files, with a glimpse of the photos and their album", async () => {
    const clip = await video("/media/Shoot/clip.mp4");
    const first = await photo("/media/Shoot/a.jpg");
    await photo("/media/Shoot/b.jpg");
    const [album] = await db.insert(albums).values({ path: "/media/Shoot", title: "Shoot" }).returning();

    const res = (await get(`/api/disk/files?root=${rootId}&path=Shoot`)).json();
    expect(res.files.map((f: { id: number }) => f.id)).toEqual([clip]);
    expect(res.photos).toMatchObject({ count: 2, album: { id: album.id, title: "Shoot" } });
    expect(res.photos.sample[0].id).toBe(first);
  });

  it("has no photos to show in a folder of videos", async () => {
    await video("/media/a.mp4");
    expect((await get(`/api/disk/files?root=${rootId}`)).json().photos).toEqual({ count: 0, sample: [], album: null });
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
    expect(res.files).toEqual([
      expect.objectContaining({ id: inside, name: "b clip.mp4", sizeBytes: 1000, watched: false }),
    ]);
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

describe("new, duplicates and previews", () => {
  const DAY = 24 * 60 * 60 * 1000;
  const row = (path: string, itemId: number, createdAt: number, contentHash: string | null = null) => ({
    rootId: 1,
    rootPath: "/media",
    path,
    sizeBytes: 1,
    watched: false,
    isVideo: true,
    itemId,
    thumbnailFile: null,
    createdAt: new Date(createdAt),
    contentHash,
  });

  it("counts a video new for a week, but never the first import", () => {
    const now = Date.UTC(2026, 5, 30);
    // Everything from one import: nothing's new.
    expect(newSince([new Date(now - DAY / 2)], now)).toBeNull();
    // An old library: the last week.
    expect(newSince([new Date(now - 90 * DAY)], now)).toBe(now - 7 * DAY);
    // A library three days old: since a day after the import.
    expect(newSince([new Date(now - 3 * DAY)], now)).toBe(now - 2 * DAY);
  });

  it("rolls up new videos, the newest's date, duplicate copies and a few previews", () => {
    const now = Date.UTC(2026, 5, 30);
    const [root] = buildTree(
      [{ id: 1, path: "/media" }],
      [
        row("/media/A/clip.mp4", 1, now - 60 * DAY, "same"),
        row("/media/A/fresh.mp4", 2, now - DAY, "fresh"),
        // Same contents under another name, and the same name with other contents.
        row("/media/B/copy.mp4", 3, now - 60 * DAY, "same"),
        row("/media/B/fresh.mp4", 4, now - 60 * DAY, "other"),
        ...Array.from({ length: 6 }, (_, i) => row(`/media/C/${i}.mp4`, 10 + i, now - 60 * DAY)),
      ],
      () => 0.5,
      now - 7 * DAY,
    );
    expect(find(root, "A")).toMatchObject({ newFiles: 1, duplicates: 1, addedAt: new Date(now - DAY).toISOString() });
    expect(find(root, "B")).toMatchObject({ newFiles: 0, duplicates: 1, files: 2 });
    expect(root).toMatchObject({ newFiles: 1, duplicates: 2 });
    expect(find(root, "C")?.previews).toHaveLength(4);
    expect(
      find(root, "A")
        ?.previews.map((p) => p.id)
        .sort(),
    ).toEqual([1, 2]);
  });

  it("suggests a folder, then a performer, named in a loose file's name", () => {
    const folders = ["Mia Malkova", "Mia", "Studio"];
    expect(suggestFolder("mia.malkova.scene.mp4", folders, [])).toEqual({ name: "Mia Malkova", exists: true });
    expect(suggestFolder("Kortney_Kane-office.mp4", folders, ["Kortney Kane"])).toEqual({
      name: "Kortney Kane",
      exists: false,
    });
    // Whole words only: "mia" isn't in "miami".
    expect(suggestFolder("miami-nights.mp4", folders, [])).toBeNull();
  });
});

describe("GET /api/disk/videos", () => {
  it("lists every video under a folder, deep ones too, in path order", async () => {
    const b = await video("/media/Studio/b.mp4");
    const a = await video("/media/Studio/2024/a.mp4");
    await video("/media/Other/c.mp4");
    const res = await get(`/api/disk/videos?root=${rootId}&path=Studio`);
    expect(res.statusCode).toBe(200);
    expect(res.json().videos.map((v: { id: number }) => v.id)).toEqual([a, b]);
  });

  it("is the owner's alone and rejects a path that climbs out", async () => {
    expect((await get(`/api/disk/videos?root=${rootId}&path=../x`)).statusCode).toBe(400);
    const guest = await signInOtherProfile();
    expect((await get(`/api/disk/videos?root=${rootId}`, guest.cookie)).statusCode).toBe(403);
  });
});

describe("loose files", () => {
  it("names other places a file name is used, and where a loose one belongs", async () => {
    await video("/media/Mia Malkova/scene.mp4");
    await video("/media/mia.malkova.new.mp4");
    await video("/media/Elsewhere/mia.malkova.new.mp4");
    await makePerformer("Kortney Kane");
    await video("/media/kortney kane office.mp4");
    const { files } = (await get(`/api/disk/files?root=${rootId}`)).json();
    const byName = Object.fromEntries(files.map((f: { name: string }) => [f.name, f]));
    expect(byName["mia.malkova.new.mp4"]).toMatchObject({
      elsewhere: ["Elsewhere/mia.malkova.new.mp4"],
      suggestion: { name: "Mia Malkova", exists: true },
    });
    expect(byName["kortney kane office.mp4"]).toMatchObject({
      elsewhere: [],
      suggestion: { name: "Kortney Kane", exists: false },
    });
  });
});
