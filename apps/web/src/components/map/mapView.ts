// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

/**
 * The library map's geometry, kept apart from drawing so it can be tested:
 * where a map point lands on screen, zooming about a point, fitting a set of
 * points, and finding the point under the pointer quickly.
 *
 * Map coordinates run 0–1000 (library/map.ts on the server). The view is a
 * scale `k` and the screen position of the map's origin.
 */

export type View = { k: number; x: number; y: number };
export type MapPoint = {
  id: number;
  x: number;
  y: number;
  region: number;
  title: string;
  thumbnailFile: string | null;
  durationSeconds: number | null;
  watched: boolean;
  taste: number | null;
};
export type MapRegion = {
  id: number;
  name: string;
  x: number;
  y: number;
  size: number;
  watchedShare: number;
  taste: number | null;
};

export const MIN_K = 0.25;
export const MAX_K = 40;
/** From this zoom on, points are drawn as posters rather than dots. */
export const POSTER_K = 5;

export const clampK = (k: number) => Math.min(MAX_K, Math.max(MIN_K, k));

export function toScreen(view: View, x: number, y: number): [number, number] {
  return [view.x + x * view.k, view.y + y * view.k];
}

export function toMap(view: View, sx: number, sy: number): [number, number] {
  return [(sx - view.x) / view.k, (sy - view.y) / view.k];
}

/** Zooms by `factor` keeping the map point under (sx, sy) where it is. */
export function zoomAt(view: View, sx: number, sy: number, factor: number): View {
  const k = clampK(view.k * factor);
  const [mx, my] = toMap(view, sx, sy);
  return { k, x: sx - mx * k, y: sy - my * k };
}

/** A view showing all of `points` in a width × height screen, with a margin. */
export function fitView(points: { x: number; y: number }[], width: number, height: number, margin = 48): View {
  if (points.length === 0 || width <= 0 || height <= 0) return { k: 1, x: 0, y: 0 };
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const spanX = Math.max(maxX - minX, 20);
  const spanY = Math.max(maxY - minY, 20);
  const k = clampK(Math.min((width - margin * 2) / spanX, (height - margin * 2) / spanY));
  return { k, x: width / 2 - ((minX + maxX) / 2) * k, y: height / 2 - ((minY + maxY) / 2) * k };
}

/** A view centred on one map point at zoom `k`. */
export function centreOn(x: number, y: number, width: number, height: number, k: number): View {
  const kk = clampK(k);
  return { k: kk, x: width / 2 - x * kk, y: height / 2 - y * kk };
}

/**
 * A coarse grid over the map, so finding the point under the pointer looks
 * at a handful of points rather than every one.
 */
export class PointIndex {
  private readonly cells = new Map<string, MapPoint[]>();
  private readonly cell: number;
  readonly points: MapPoint[];
  constructor(points: MapPoint[], cell = 20) {
    this.points = points;
    this.cell = cell;
    for (const p of points) {
      const key = this.key(p.x, p.y);
      const list = this.cells.get(key);
      if (list) list.push(p);
      else this.cells.set(key, [p]);
    }
  }

  private key(x: number, y: number) {
    return `${Math.floor(x / this.cell)}:${Math.floor(y / this.cell)}`;
  }

  /** The nearest point within `radius` map units of (x, y), or null. */
  nearest(x: number, y: number, radius: number): MapPoint | null {
    const reach = Math.ceil(radius / this.cell);
    const cx = Math.floor(x / this.cell);
    const cy = Math.floor(y / this.cell);
    let best: MapPoint | null = null;
    let bestD = radius * radius;
    for (let i = cx - reach; i <= cx + reach; i++) {
      for (let j = cy - reach; j <= cy + reach; j++) {
        for (const p of this.cells.get(`${i}:${j}`) ?? []) {
          const d = (p.x - x) ** 2 + (p.y - y) ** 2;
          if (d <= bestD) {
            bestD = d;
            best = p;
          }
        }
      }
    }
    return best;
  }
}

/** The part of the map on screen, in map units, with a little extra round the edge. */
export function visibleBounds(view: View, width: number, height: number, pad = 20) {
  const [x0, y0] = toMap(view, -pad, -pad);
  const [x1, y1] = toMap(view, width + pad, height + pad);
  return { x0, y0, x1, y1 };
}

/** One colour per region, around the wheel, warm first. */
export function regionHue(region: number): number {
  return (330 + region * 47) % 360;
}

/** Titles containing every word typed, best (shortest) first. */
export function findByTitle(points: MapPoint[], query: string, limit = 8): MapPoint[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  return points
    .filter((p) => words.every((w) => p.title.toLowerCase().includes(w)))
    .sort((a, b) => a.title.length - b.title.length || a.id - b.id)
    .slice(0, limit);
}
