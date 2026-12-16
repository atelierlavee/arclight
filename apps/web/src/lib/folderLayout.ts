// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

/**
 * The maths behind the Folders treemap: the open folder as a wall of
 * rectangles, each as big as its share. Plain functions, no DOM, so they're
 * testable and the component only draws.
 */

export type Metric = "bytes" | "files" | "photos";

type Counts = { files: number; photos: number; bytes: number };

export function metricOf(folder: Counts, metric: Metric): number {
  return metric === "bytes" ? folder.bytes : metric === "photos" ? folder.photos : folder.files;
}

/** "12 videos, 40 photos", leaving out whichever is none. */
export function countLabel(counts: { files: number; photos: number }): string {
  const parts: string[] = [];
  if (counts.files > 0) parts.push(`${counts.files.toLocaleString()} ${counts.files === 1 ? "video" : "videos"}`);
  if (counts.photos > 0) parts.push(`${counts.photos.toLocaleString()} ${counts.photos === 1 ? "photo" : "photos"}`);
  return parts.join(", ") || "Empty";
}

/** What sits directly in a folder, not in the folders under it. */
export function looseIn(folder: Counts & { folders: Counts[] }): Counts {
  return {
    files: folder.files - folder.folders.reduce((sum, c) => sum + c.files, 0),
    photos: folder.photos - folder.folders.reduce((sum, c) => sum + c.photos, 0),
    bytes: folder.bytes - folder.folders.reduce((sum, c) => sum + c.bytes, 0),
  };
}

/** The folder above `path`, "" for one directly in the scan folder. */
export function parentOf(path: string): string {
  return path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
}

/**
 * Ten hues that sit well together and apart: indigo, teal, amber, coral,
 * violet, sky, emerald, orange, rose, lime. Each folder in the open one
 * takes the next, as a thin accent on its tile.
 */
export const PALETTE = [268, 190, 75, 25, 305, 235, 160, 50, 350, 125] as const;

export function accent(index: number | null, alpha = 1): string {
  if (index === null) return `oklch(0.7 0.01 260 / ${alpha})`;
  return `oklch(0.72 0.15 ${PALETTE[index % PALETTE.length]} / ${alpha})`;
}

/* ── Tiles ────────────────────────────────────────────────────────────── */

type TileFolder = Counts & { name: string; path: string; folders: TileFolder[] };

export type Tile<T extends TileFolder> = {
  key: string;
  kind: "folder" | "loose";
  /** The folder, for a folder tile. */
  folder: T | null;
  name: string;
  counts: Counts;
  value: number;
  /** Its colour, by its place among its siblings; null for loose files. */
  colour: number | null;
};

/**
 * What the open folder's wall is made of: its folders, biggest first by the
 * chosen measure (all of them, even the empty ones by it, last). At the top
 * of a scan folder, files sitting there with no folder of their own are one
 * more tile, "Loose files"; deeper down a folder's files are simply its own,
 * listed under the wall, and get no tile.
 */
export function tilesFor<T extends TileFolder>(folder: T, metric: Metric, atTop = folder.path === ""): Tile<T>[] {
  const children = [...(folder.folders as T[])].sort(
    (a, b) => metricOf(b, metric) - metricOf(a, metric) || a.name.localeCompare(b.name, undefined, { numeric: true }),
  );
  const tiles: Tile<T>[] = children.map((child, index) => ({
    key: child.path,
    kind: "folder",
    folder: child,
    name: child.name,
    counts: { files: child.files, photos: child.photos, bytes: child.bytes },
    value: metricOf(child, metric),
    colour: index,
  }));
  const loose = looseIn(folder);
  if (atTop && loose.files + loose.photos > 0) {
    tiles.push({
      key: "\u0000loose",
      kind: "loose",
      folder: null,
      name: "Loose files",
      counts: loose,
      value: metricOf(loose, metric),
      colour: null,
    });
  }
  return tiles;
}

/* ── Sorting ──────────────────────────────────────────────────────────── */

export const FOLDER_SORTS = [
  { key: "size", label: "Biggest" },
  { key: "videos", label: "Most videos" },
  { key: "recent", label: "Recently added" },
  { key: "name", label: "Name" },
  { key: "watched", label: "Most watched" },
  { key: "unwatched", label: "Least watched" },
] as const;
export type FolderSort = (typeof FOLDER_SORTS)[number]["key"];

const byName = (a: { name: string }, b: { name: string }) =>
  a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });

/** The share of a folder's videos watched; -1 for a folder with none, so it sorts last either way. */
const watchedShare = (folder: TileFolder | null) =>
  folder && folder.files > 0 ? ((folder as TileFolder & { watched?: number }).watched ?? 0) / folder.files : -1;

/** When a folder's newest video arrived, in ms; 0 when unknown, so it sorts last. */
const addedAt = (folder: TileFolder | null) => {
  const at = (folder as (TileFolder & { addedAt?: string | null }) | null)?.addedAt;
  return at ? Date.parse(at) : 0;
};

/**
 * Tiles in the chosen order, ties by name. Colours stay as `tilesFor` gave
 * them, so a folder keeps its colour whatever the order. Loose files stay last.
 */
export function sortTiles<T extends TileFolder>(
  tiles: Tile<T>[],
  sort: FolderSort,
  /** Paths of pinned folders: these come first, in the same order among themselves. */
  pinned: ReadonlySet<string> = new Set(),
): Tile<T>[] {
  const folders = tiles.filter((t) => t.kind === "folder");
  const rest = tiles.filter((t) => t.kind !== "folder");
  const compare: Record<FolderSort, (a: Tile<T>, b: Tile<T>) => number> = {
    size: (a, b) => b.counts.bytes - a.counts.bytes,
    videos: (a, b) => b.counts.files - a.counts.files,
    recent: (a, b) => addedAt(b.folder) - addedAt(a.folder),
    name: () => 0,
    watched: (a, b) => watchedShare(b.folder) - watchedShare(a.folder),
    unwatched: (a, b) => {
      const wa = watchedShare(a.folder);
      const wb = watchedShare(b.folder);
      // Folders with no videos last, not first.
      return (wa < 0 ? 2 : wa) - (wb < 0 ? 2 : wb);
    },
  };
  const isPinned = (t: Tile<T>) => (t.folder && pinned.has(t.folder.path) ? 0 : 1);
  return [...folders.sort((a, b) => isPinned(a) - isPinned(b) || compare[sort](a, b) || byName(a, b)), ...rest];
}

/* ── Packing ──────────────────────────────────────────────────────────── */

export type Placed = { col: number; row: number; size: number };

/**
 * Places square tiles on a grid `cols` wide with no holes between them.
 *
 * Fills from the top like a skyline: each tile goes in the lowest, leftmost
 * stretch of open cells. When the next tile won't fit there at its wanted
 * size, the next one that will goes first instead (looking a few ahead), so
 * sizes are kept and the order bends only a little; failing that, the tile
 * takes the nearest size that fits. A stretch is never left narrower than
 * the smallest tile, so every stretch can always be filled. The only open
 * cells are along the bottom, after the last tile.
 *
 * Returns each tile's place in the order given. `wanted` sizes are at least
 * `minSize`; `cols` at least `minSize`.
 */
export function packTiles(wanted: number[], cols: number, minSize = 2, lookAhead = 6): Placed[] {
  const heights = new Array<number>(cols).fill(0);
  const out = new Array<Placed>(wanted.length);
  const pending = wanted.map((_, i) => i);
  while (pending.length > 0) {
    // The lowest stretch of columns at one height, leftmost first.
    const low = Math.min(...heights);
    const start = heights.indexOf(low);
    let width = 0;
    while (start + width < cols && heights[start + width] === low) width++;
    // Fits, leaving no sliver too narrow to fill.
    const fits = (s: number) => s >= minSize && s <= width && (width - s === 0 || width - s >= minSize);
    let pick = pending.slice(0, lookAhead).findIndex((i) => fits(wanted[i]));
    let size: number;
    if (pick >= 0) size = wanted[pending[pick]];
    else {
      // Nothing near fits as it is: the next tile, at the nearest size that does.
      pick = 0;
      const want = wanted[pending[0]];
      size = Math.min(width, minSize);
      for (let d = 0; d <= width; d++) {
        if (fits(want - d)) {
          size = want - d;
          break;
        }
        if (fits(want + d)) {
          size = want + d;
          break;
        }
      }
    }
    const [index] = pending.splice(pick, 1);
    for (let c = start; c < start + size; c++) heights[c] = low + size;
    out[index] = { col: start, row: low, size };
  }
  return out;
}

/* ── Moving between tiles ─────────────────────────────────────────────── */

/**
 * The tile to move to from tile `from` in direction `step`. Tiles that line
 * up with it that way (share some rows, for left and right; some columns, for
 * up and down) come first, nearest first; failing those, the nearest within
 * 45° of the direction. Null at the edge.
 */
export function nearestTile(placed: Placed[], from: number, [dx, dy]: [number, number]): number | null {
  const here = placed[from];
  const centre = (p: Placed) => [p.col + p.size / 2, p.row + p.size / 2] as const;
  const [fx, fy] = centre(here);
  // Whether two spans [a, a+n) and [b, b+m) share any cells.
  const overlaps = (a: number, n: number, b: number, m: number) => a < b + m && b < a + n;
  let best: { index: number; lined: boolean; distance: number } | null = null;
  placed.forEach((p, i) => {
    if (i === from) return;
    const [x, y] = centre(p);
    const along = (x - fx) * dx + (y - fy) * dy;
    if (along <= 0.01) return;
    const across = Math.abs(dx ? y - fy : x - fx);
    const lined = dx ? overlaps(here.row, here.size, p.row, p.size) : overlaps(here.col, here.size, p.col, p.size);
    if (!lined && across > along) return;
    const distance = along + across;
    if (!best || (lined && !best.lined) || (lined === best.lined && distance < best.distance)) {
      best = { index: i, lined, distance };
    }
  });
  return best === null ? null : (best as { index: number }).index;
}
