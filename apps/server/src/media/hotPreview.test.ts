// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { hotMoments, hotOffsets, hotPreviewPathFor } from "./hotPreview.js";
import { previewSegmentOffsets } from "./preview.js";

const none = { fire: [], chapters: [], heatmap: [] };

describe("hotMoments", () => {
  it("ranks clustered fire marks first, then chapters and replays", () => {
    const heatmap = new Array(50).fill(0);
    heatmap[40] = 2; // 1200s video: bucket 40 is around 972s
    const moments = hotMoments({ fire: [300, 304, 600], chapters: [800], heatmap }, 1200);
    expect(moments[0]).toBe(300);
    expect(moments).toContain(600);
    expect(moments).toContain(805);
    expect(moments.some((at) => Math.abs(at - 972) < 13)).toBe(true);
  });

  it("treats marks close together as one moment", () => {
    expect(hotMoments({ ...none, fire: [100, 102, 104, 106] }, 600)).toEqual([100]);
  });

  it("ignores single replays and anything past the end", () => {
    const heatmap = new Array(50).fill(1);
    expect(hotMoments({ fire: [900], chapters: [], heatmap }, 600)).toEqual([]);
  });
});

describe("hotOffsets", () => {
  it("keeps the ordinary first segment, then the hot moments in order", () => {
    const offsets = hotOffsets({ ...none, fire: [700, 300] }, 1200)!;
    expect(offsets[0]).toBe(previewSegmentOffsets(1200)[0]);
    expect(offsets.slice(1)).toEqual([299.25, 699.25]);
  });

  it("is null with too little heat to beat the ordinary montage", () => {
    expect(hotOffsets(none, 1200)).toBeNull();
    expect(hotOffsets({ ...none, fire: [500] }, 1200)).toBeNull();
    expect(hotOffsets({ ...none, fire: [5, 9] }, 8)).toBeNull();
  });

  it("names each cut after its moments", () => {
    const a = hotPreviewPathFor(7, "abc", [1, 2, 3]);
    expect(a).toMatch(/7-abc\.hot-[0-9a-f]{10}\.mp4$/);
    expect(hotPreviewPathFor(7, "abc", [1, 2, 4])).not.toBe(a);
  });
});

describe("with parts cut", () => {
  it("never shows a cut part, however hot", () => {
    const signals = { ...none, fire: [300, 500, 700], cuts: [{ startSeconds: 290, endSeconds: 320 }] };
    const offsets = hotOffsets(signals, 1200)!;
    expect(offsets.slice(1)).toEqual([499.25, 699.25]);
  });

  it("drops the opening too when it was cut, with heat or without", () => {
    const ordinary = previewSegmentOffsets(1200);
    const cuts = [{ startSeconds: 0, endSeconds: ordinary[0] + 1 }];
    expect(hotOffsets({ ...none, cuts }, 1200)).toEqual(ordinary.slice(1));
    expect(hotOffsets({ ...none, fire: [300, 500], cuts }, 1200)).toEqual([299.25, 499.25]);
  });

  it("shows what's left when every ordinary segment was cut", () => {
    const cuts = [{ startSeconds: 100, endSeconds: 1200 }];
    expect(hotOffsets({ ...none, cuts }, 1200)).toEqual([48.75]);
  });

  it("drops the ordinary montage's cut segments when there's no heat", () => {
    const ordinary = hotOffsets({ ...none, cuts: [{ startSeconds: 1190, endSeconds: 1200 }] }, 1200);
    expect(ordinary).toBeNull();
    const kept = hotOffsets({ ...none, cuts: [{ startSeconds: 400, endSeconds: 800 }] }, 1200)!;
    expect(kept.length).toBeGreaterThan(1);
    expect(kept.slice(1).every((at) => at < 400 || at >= 800)).toBe(true);
  });
});
