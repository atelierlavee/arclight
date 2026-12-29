// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { mergeSpans, touchesCut, uncutPart, type Span } from "./cuts.js";

const span = (startSeconds: number, endSeconds: number): Span => ({ startSeconds, endSeconds });

describe("mergeSpans", () => {
  it("joins what overlaps or touches, in order, and leaves the rest", () => {
    expect(mergeSpans([span(50, 60), span(10, 20), span(15, 30), span(30, 35)])).toEqual([span(10, 35), span(50, 60)]);
  });
  it("keeps a cut inside a bigger one from shortening it", () => {
    expect(mergeSpans([span(10, 100), span(20, 30)])).toEqual([span(10, 100)]);
  });
});

describe("uncutPart", () => {
  it("is the longest piece left", () => {
    expect(uncutPart(0, 100, [span(20, 30)])).toEqual([30, 100]);
    expect(uncutPart(0, 100, [span(70, 200)])).toEqual([0, 70]);
    expect(uncutPart(0, 100, [])).toEqual([0, 100]);
  });
  it("is nothing when all of it was cut", () => {
    expect(uncutPart(10, 20, [span(0, 50)])).toBeNull();
  });
});

it("a stretch that only meets a cut's edge doesn't touch it", () => {
  expect(touchesCut(10, 20, [span(20, 30)])).toBe(false);
  expect(touchesCut(10, 21, [span(20, 30)])).toBe(true);
});
