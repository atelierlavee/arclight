// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { crumbs, extension, findFolder, parentPath, searchFolders, type DiskFolder } from "./diskApi";

const f = (name: string, path: string, folders: DiskFolder[] = []): DiskFolder => ({
  name,
  path,
  files: 1,
  bytes: 1,
  watched: 0,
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
