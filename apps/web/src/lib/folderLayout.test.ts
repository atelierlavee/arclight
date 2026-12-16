// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { countLabel, looseIn, metricOf, nearestTile, packTiles, parentOf, sortTiles, tilesFor } from "./folderLayout";

type F = { name: string; path: string; files: number; photos: number; bytes: number; folders: F[] };
const f = (path: string, files: number, photos: number, bytes: number, folders: F[] = []): F => ({
  name: path.split("/").pop() || "media",
  path,
  files,
  photos,
  bytes,
  folders,
});

// 1000 bytes: big 600, small 100, pics 100, two tiny 4s, 192 loose.
const root = f("", 10, 40, 1000, [
  f("small", 1, 0, 100),
  f("big", 6, 0, 600),
  f("pics", 0, 40, 100),
  f("tiny-a", 0, 0, 4),
  f("tiny-b", 0, 0, 4),
]);

describe("tiles", () => {
  it("are every folder, biggest first (ties by name), then what's loose", () => {
    const tiles = tilesFor(root, "bytes");
    expect(tiles.map((t) => t.key)).toEqual(["big", "pics", "small", "tiny-a", "tiny-b", "\u0000loose"]);
    expect(tiles.at(-1)).toMatchObject({ kind: "loose", value: 192, colour: null });
  });

  it("order by videos or photos, keeping folders with none of them at the end", () => {
    expect(
      tilesFor(root, "files")
        .map((t) => t.key)
        .slice(0, 2),
    ).toEqual(["big", "small"]);
    expect(tilesFor(root, "photos")[0].key).toBe("pics");
    expect(tilesFor(f("x", 0, 0, 0), "bytes")).toEqual([]);
  });

  it("makes a loose-files tile only at the top of a scan folder", () => {
    const inside = f("a", 5, 0, 500, [f("a/b", 2, 0, 200)]);
    expect(tilesFor(inside, "bytes").map((t) => t.kind)).toEqual(["folder"]);
    expect(tilesFor({ ...inside, path: "" }, "bytes").map((t) => t.kind)).toEqual(["folder", "loose"]);
  });
});

describe("counts", () => {
  it("finds what's loose, and says videos and photos", () => {
    expect(looseIn(root)).toEqual({ files: 3, photos: 0, bytes: 192 });
    expect(countLabel({ files: 2, photos: 3 })).toBe("2 videos, 3 photos");
    expect(countLabel({ files: 0, photos: 0 })).toBe("Empty");
    expect(metricOf(root, "photos")).toBe(40);
    expect(parentOf("a/b")).toBe("a");
  });
});

describe("packTiles", () => {
  const holes = (placed: { col: number; row: number; size: number }[], cols: number) => {
    const filled = new Set<string>();
    for (const p of placed)
      for (let c = p.col; c < p.col + p.size; c++)
        for (let r = p.row; r < p.row + p.size; r++) {
          expect(filled.has(`${c},${r}`)).toBe(false); // no overlap
          expect(c).toBeLessThan(cols);
          filled.add(`${c},${r}`);
        }
    // Every open cell lies below some column's top: count cells under the
    // lowest column's height that are empty — those would be holes.
    const tops = Array.from({ length: cols }, (_, c) =>
      Math.max(0, ...placed.filter((p) => c >= p.col && c < p.col + p.size).map((p) => p.row + p.size)),
    );
    let missing = 0;
    for (let c = 0; c < cols; c++) for (let r = 0; r < tops[c]; r++) if (!filled.has(`${c},${r}`)) missing++;
    return missing;
  };

  it("leaves no holes for any mix of sizes and widths", () => {
    let seed = 7;
    const rand = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    for (let cols = 4; cols <= 16; cols++) {
      const wanted = Array.from({ length: 60 }, () => 2 + Math.floor(rand() * 3));
      expect(holes(packTiles(wanted, cols), cols)).toBe(0);
    }
  });

  it("with single-cell tiles, keeps every big one big and leaves no holes", () => {
    let seed = 11;
    const rand = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    for (let cols = 2; cols <= 8; cols++) {
      const wanted = Array.from({ length: 60 }, () => (rand() < 0.3 ? 2 : 1));
      const placed = packTiles(wanted, cols, 1);
      expect(holes(placed, cols)).toBe(0);
      // Every big tile stays big, but a lone last one or two at the end may not have room.
      const kept = placed.filter((p, i) => p.size === wanted[i]).length;
      expect(kept).toBeGreaterThanOrEqual(wanted.length - 2);
    }
  });

  it("keeps the wanted size where it fits", () => {
    expect(packTiles([3, 3], 6)).toEqual([
      { col: 0, row: 0, size: 3 },
      { col: 3, row: 0, size: 3 },
    ]);
  });
});

describe("sortTiles", () => {
  const f = (name: string, files: number, bytes: number, watched: number) => ({
    name,
    path: name,
    files,
    photos: 0,
    bytes,
    photoBytes: 0,
    watched,
    folders: [],
  });
  const root = { ...f("", 0, 0, 0), folders: [f("b", 10, 100, 9), f("a", 4, 400, 0), f("c", 0, 50, 0)] };
  const order = (sort: Parameters<typeof sortTiles>[1]) => sortTiles(tilesFor(root, "bytes"), sort).map((t) => t.name);

  it("orders by each choice, folders with no videos last when by watched", () => {
    expect(order("size")).toEqual(["a", "b", "c"]);
    expect(order("videos")).toEqual(["b", "a", "c"]);
    expect(order("name")).toEqual(["a", "b", "c"]);
    expect(order("watched")).toEqual(["b", "a", "c"]);
    expect(order("unwatched")).toEqual(["a", "b", "c"]);
  });

  it("puts pinned folders first, and sorts by when the newest video arrived", () => {
    expect(sortTiles(tilesFor(root, "bytes"), "size", new Set(["c"])).map((t) => t.name)).toEqual(["c", "a", "b"]);
    const dated = {
      ...root,
      folders: [
        { ...f("old", 1, 1, 0), addedAt: "2026-01-01T00:00:00Z" },
        { ...f("none", 1, 1, 0), addedAt: null },
        { ...f("new", 1, 1, 0), addedAt: "2026-06-01T00:00:00Z" },
      ],
    };
    expect(sortTiles(tilesFor(dated, "bytes"), "recent").map((t) => t.name)).toEqual(["new", "old", "none"]);
  });

  it("keeps each folder's colour whatever the order", () => {
    const colours = (sort: Parameters<typeof sortTiles>[1]) =>
      Object.fromEntries(sortTiles(tilesFor(root, "bytes"), sort).map((t) => [t.name, t.colour]));
    expect(colours("name")).toEqual(colours("size"));
  });
});

describe("nearestTile", () => {
  // A big tile on the left, two small ones stacked on its right, one below.
  const placed = [
    { col: 0, row: 0, size: 4 },
    { col: 4, row: 0, size: 2 },
    { col: 4, row: 2, size: 2 },
    { col: 0, row: 4, size: 2 },
  ];

  it("moves to the nearest tile that way, and nowhere at an edge", () => {
    expect(nearestTile(placed, 0, [1, 0])).toBe(1);
    expect(nearestTile(placed, 2, [-1, 0])).toBe(0);
    expect(nearestTile(placed, 1, [0, 1])).toBe(2);
    expect(nearestTile(placed, 0, [0, 1])).toBe(3);
    expect(nearestTile(placed, 1, [1, 0])).toBeNull();
    expect(nearestTile(placed, 0, [0, -1])).toBeNull();
  });
});
