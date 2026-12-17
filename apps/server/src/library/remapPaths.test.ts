// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "../db/client.js";
import { albums, libraryRoots, mediaFiles } from "../db/schema.js";
import { resetDatabase, testApp } from "../test/harness.js";
import { attachFile, makeItem, makeLibraryAt } from "../test/fixtures.js";
import { remapLibraryPaths, samplePathsExist } from "./remapPaths.js";

beforeAll(async () => {
  await testApp();
});
beforeEach(async () => {
  await resetDatabase();
});

async function paths() {
  return {
    roots: (await db.select({ path: libraryRoots.path }).from(libraryRoots)).map((r) => r.path).sort(),
    files: (await db.select({ path: mediaFiles.path }).from(mediaFiles)).map((r) => r.path).sort(),
    albums: (await db.select({ path: albums.path }).from(albums)).map((r) => r.path).sort(),
  };
}

describe("remapLibraryPaths", () => {
  it("moves Docker paths to where the files really are, whole folders only", async () => {
    const media = await makeLibraryAt("/media");
    const ext = await makeLibraryAt("/host/volumes/External");
    const item = await makeItem(media.libraryId);
    await attachFile(item, media.rootId, "/media/Studio/a.mp4");
    // Shares a prefix with /media but is a different folder.
    await attachFile(item, media.rootId, "/mediafoo/b.mp4");
    await attachFile(item, ext.rootId, "/host/volumes/External/c.mp4");
    await db.insert(albums).values({ path: "/media/Photos", title: "Photos" } as typeof albums.$inferInsert);

    const updated = await remapLibraryPaths([
      { from: "/media/", to: "/Users/me/Library Videos" },
      { from: "/host/volumes", to: "/Volumes" },
    ]);

    expect(await paths()).toEqual({
      roots: ["/Users/me/Library Videos", "/Volumes/External"],
      files: ["/Users/me/Library Videos/Studio/a.mp4", "/Volumes/External/c.mp4", "/mediafoo/b.mp4"],
      albums: ["/Users/me/Library Videos/Photos"],
    });
    expect(updated).toBe(5);
  });

  it("changes nothing when a move would collide with a path already there", async () => {
    const lib = await makeLibraryAt("/media");
    await makeLibraryAt("/Volumes/Lib");
    const item = await makeItem(lib.libraryId);
    await attachFile(item, lib.rootId, "/media/a.mp4");
    await expect(remapLibraryPaths([{ from: "/media", to: "/Volumes/Lib" }])).rejects.toThrow();
    expect(await paths()).toEqual({ roots: ["/Volumes/Lib", "/media"], files: ["/media/a.mp4"], albums: [] });
  });

  it("ignores relative and no-op rules", async () => {
    await makeLibraryAt("/media");
    expect(await remapLibraryPaths([{ from: "media", to: "/x" }, { from: "/media", to: "/media" }])).toBe(0);
    expect((await paths()).roots).toEqual(["/media"]);
  });
});

describe("samplePathsExist", () => {
  it("counts which stored files are really there", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "remap-"));
    await writeFile(path.join(dir, "here.mp4"), "");
    const lib = await makeLibraryAt(dir);
    const item = await makeItem(lib.libraryId);
    await attachFile(item, lib.rootId, path.join(dir, "here.mp4"));
    await attachFile(item, lib.rootId, path.join(dir, "gone.mp4"));
    expect(await samplePathsExist()).toEqual({
      checked: 2,
      found: 1,
      missingExample: path.join(dir, "gone.mp4"),
    });
  });
});
