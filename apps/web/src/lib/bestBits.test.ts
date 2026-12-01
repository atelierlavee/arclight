// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { planBestBits, type BestBit } from "./bestBits";

const bit = (itemId: number, startSeconds: number): BestBit => ({
  itemId,
  title: `Video ${itemId}`,
  thumbnailFile: null,
  durationSeconds: 1000,
  startSeconds,
  endSeconds: startSeconds + 60,
  source: "chapter",
  label: null,
});

describe("planBestBits", () => {
  it("groups a video's clips in playback order, each video once", () => {
    const { order, clips } = planBestBits([bit(1, 600), bit(2, 30), bit(1, 120)]);
    expect([...order].sort()).toEqual([1, 2]);
    expect(clips[1]).toEqual([
      { start: 120, end: 180 },
      { start: 600, end: 660 },
    ]);
  });

  it("keeps to the page's own videos when told which", () => {
    const { order } = planBestBits([bit(1, 0), bit(2, 0), bit(3, 0)], new Set([2, 3]));
    expect([...order].sort()).toEqual([2, 3]);
  });
});
