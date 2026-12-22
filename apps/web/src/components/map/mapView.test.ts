// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { centreOn, findByTitle, fitView, MAX_K, MIN_K, PointIndex, toMap, toScreen, zoomAt, type MapPoint } from "./mapView";

const point = (id: number, x: number, y: number, title = `Scene ${id}`): MapPoint => ({
  id,
  x,
  y,
  region: 1,
  title,
  thumbnailFile: null,
  durationSeconds: 600,
  watched: false,
  taste: null,
});

describe("map view", () => {
  it("turns map places into screen places and back", () => {
    const view = { k: 2.5, x: 40, y: -10 };
    const [sx, sy] = toScreen(view, 100, 200);
    expect(toMap(view, sx, sy)).toEqual([100, 200]);
  });

  it("zooms around the pointer, keeping the place under it still", () => {
    const view = { k: 1, x: 0, y: 0 };
    const before = toMap(view, 300, 200);
    const zoomed = zoomAt(view, 300, 200, 3);
    expect(zoomed.k).toBe(3);
    const after = toMap(zoomed, 300, 200);
    expect(after[0]).toBeCloseTo(before[0]);
    expect(after[1]).toBeCloseTo(before[1]);
  });

  it("never zooms past its limits", () => {
    expect(zoomAt({ k: 1, x: 0, y: 0 }, 0, 0, 1000).k).toBe(MAX_K);
    expect(zoomAt({ k: 1, x: 0, y: 0 }, 0, 0, 0.0001).k).toBe(MIN_K);
  });

  it("fits every point on screen", () => {
    const points = [point(1, 100, 100), point(2, 900, 500)];
    const view = fitView(points, 800, 600);
    for (const p of points) {
      const [sx, sy] = toScreen(view, p.x, p.y);
      expect(sx).toBeGreaterThanOrEqual(0);
      expect(sx).toBeLessThanOrEqual(800);
      expect(sy).toBeGreaterThanOrEqual(0);
      expect(sy).toBeLessThanOrEqual(600);
    }
  });

  it("centres on a place", () => {
    const view = centreOn(250, 750, 800, 600, 4);
    const [sx, sy] = toScreen(view, 250, 750);
    expect(sx).toBeCloseTo(400);
    expect(sy).toBeCloseTo(300);
  });

  it("finds the nearest point within reach, and nothing beyond it", () => {
    const index = new PointIndex([point(1, 10, 10), point(2, 50, 50), point(3, 52, 49)]);
    expect(index.nearest(51.5, 49.2, 5)?.id).toBe(3);
    expect(index.nearest(11, 11, 5)?.id).toBe(1);
    expect(index.nearest(200, 200, 5)).toBeNull();
  });

  it("finds titles by every word typed, shortest first", () => {
    const points = [point(1, 0, 0, "Night swim at the villa"), point(2, 0, 0, "Villa night"), point(3, 0, 0, "Morning")];
    expect(findByTitle(points, "villa NIGHT").map((p) => p.id)).toEqual([2, 1]);
    expect(findByTitle(points, "  ")).toEqual([]);
  });
});
