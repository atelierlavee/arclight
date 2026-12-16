// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { crumbs, extension, findFolder, parentPath, searchFolders, sortFiles, type DiskFolder } from "./diskApi";

const f = (name: string, path: string, folders: DiskFolder[] = []): DiskFolder => ({
  name,
  path,
  files: 1,
  photos: 0,
  bytes: 1,
  photoBytes: 0,
  watched: 0,
  cover: null,
  looseCover: null,
  previews: [],
  newFiles: 0,
  addedAt: null,
  duplicates: 0,
  folders,
});

const root = f("media", "", [f("Studio A", "Studio A", [f("2024", "Studio A/2024")]), f("Loose", "Loose")]);

describe("the folder tree", () => {
  it("finds a folder by path, or null once it's gone", () => {
    expect(findFolder(root, "")).toBe(root);
    expect(findFolder(root, "Studio A/2024")?.name).toBe("2024");
    expect(findFolder(root, "Studio A/2023")).toBeNull();
  });

  it("walks the breadcrumb and climbs a folder", () => {
    expect(crumbs("a/b")).toEqual([
      { name: "a", path: "a" },
      { name: "b", path: "a/b" },
    ]);
    expect(crumbs("")).toEqual([]);
    expect(parentPath("a/b")).toBe("a");
    expect(parentPath("a")).toBe("");
  });

  it("finds folders by name anywhere, case aside", () => {
    expect(searchFolders(root, "2024").map((x) => x.path)).toEqual(["Studio A/2024"]);
    expect(searchFolders(root, "studio").map((x) => x.path)).toEqual(["Studio A"]);
    expect(searchFolders(root, "  ")).toEqual([]);
  });

  it("reads an extension, not a dot in the middle of a name", () => {
    expect(extension("clip.mp4")).toBe("MP4");
    expect(extension("v1.2 final cut")).toBe("");
    expect(extension(".hidden")).toBe("");
  });
});

describe("sorting files", () => {
  const file = (
    name: string,
    sizeBytes: number,
    durationSeconds: number,
    addedAt: string,
    watched = false,
    positionSeconds = 0,
  ) => ({
    id: sizeBytes,
    name,
    title: name,
    sizeBytes,
    durationSeconds,
    thumbnailFile: null,
    modifiedAt: addedAt,
    watched,
    positionSeconds,
    addedAt,
    elsewhere: [],
    suggestion: null,
  });
  const files = [
    file("b 10.mp4", 3, 30, "2026-01-03T00:00:00Z", true),
    file("b 2.mp4", 1, 90, "2026-01-01T00:00:00Z", false, 20),
    file("a.mp4", 2, 60, "2026-01-02T00:00:00Z"),
  ];
  const names = (sort: Parameters<typeof sortFiles>[1]) => sortFiles(files, sort).map((f) => f.name);

  it("orders by each choice", () => {
    expect(names("name")).toEqual(["a.mp4", "b 2.mp4", "b 10.mp4"]);
    expect(names("size")).toEqual(["b 10.mp4", "a.mp4", "b 2.mp4"]);
    expect(names("length")).toEqual(["b 2.mp4", "a.mp4", "b 10.mp4"]);
    expect(names("added")).toEqual(["b 10.mp4", "a.mp4", "b 2.mp4"]);
    expect(names("unwatched")).toEqual(["b 2.mp4", "a.mp4", "b 10.mp4"]);
  });
});
