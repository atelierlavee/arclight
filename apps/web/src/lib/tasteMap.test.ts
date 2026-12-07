// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { layoutTasteMap, MAX_R, MIN_R, pack } from "./tasteMap";
import type { PerformerNetwork } from "./performerApi";

function overlaps(circles: { x: number; y: number; r: number }[]): boolean {
  for (let a = 0; a < circles.length; a += 1) {
    for (let b = a + 1; b < circles.length; b += 1) {
      const d = Math.hypot(circles[a].x - circles[b].x, circles[a].y - circles[b].y);
      if (d < circles[a].r + circles[b].r - 0.5) return true;
    }
  }
  return false;
}

const node = (id: number, watchedSeconds: number) =>
  ({
    id,
    name: `P${id}`,
    watchedSeconds,
    videoCount: 3,
    topStudio: null,
    hasImage: false,
    hasBanner: false,
    isFavorite: false,
    representativeItemId: null,
    imagePositionX: 50,
    imagePositionY: 0,
    imageScale: 100,
  }) as PerformerNetwork["nodes"][number];

describe("pack", () => {
  it("places circles of mixed sizes without overlap", () => {
    const radii = Array.from({ length: 80 }, (_, i) => 6 + ((i * 37) % 40));
    expect(overlaps(pack(radii))).toBe(false);
  });

  it("is the same every time", () => {
    const radii = [30, 10, 20, 5, 25];
    expect(pack(radii)).toEqual(pack(radii));
  });
});

describe("layoutTasteMap", () => {
  it("puts each performer in the studio they have most videos from, sized by watching", () => {
    const network: PerformerNetwork = {
      by: "studios",
      nodes: [node(1, 3600), node(2, 0), node(3, 900), node(4, 100)],
      edges: [],
      studios: [
        { id: 10, name: "Alpha", videoCount: 5 },
        { id: 20, name: "Beta", videoCount: 5 },
      ],
      memberships: [
        { performerId: 1, studioId: 10, videos: 4 },
        { performerId: 1, studioId: 20, videos: 1 },
        { performerId: 2, studioId: 20, videos: 2 },
        { performerId: 3, studioId: 20, videos: 2 },
        { performerId: 3, studioId: 10, videos: 2 },
      ],
    };
    const { studios } = layoutTasteMap(network);
    const members = Object.fromEntries(studios.map((s) => [s.name, s.performers.map((p) => p.id).sort()]));
    // 3 ties between the two, so the lower studio id wins; 4 has no studio.
    expect(members).toEqual({ Alpha: [1, 3], Beta: [2], "No studio": [4] });
    const all = studios.flatMap((s) => s.performers);
    expect(all.find((p) => p.id === 1)!.r).toBe(MAX_R);
    expect(all.find((p) => p.id === 2)!.r).toBe(MIN_R);
    expect(overlaps(all)).toBe(false);
    expect(overlaps(studios)).toBe(false);
  });
});
