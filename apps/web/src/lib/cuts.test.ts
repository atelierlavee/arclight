// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { cutAt, formatEdge, parseEdge, skipOverCuts, startOutsideCuts, type Cut } from "./cuts";

const cut = (id: number, startSeconds: number, endSeconds: number): Cut => ({ id, startSeconds, endSeconds });
const cuts = [cut(1, 100, 200), cut(2, 300, 310)];

it("knows which cut a moment is in", () => {
  expect(cutAt(cuts, 99.9)).toBeUndefined();
  expect(cutAt(cuts, 100)?.id).toBe(1);
  // A seek to the end that lands a hair early is still past it.
  expect(cutAt(cuts, 199.99)).toBeUndefined();
});

it("starts past the cut a start lands in, through cuts that meet, but not past the end", () => {
  expect(startOutsideCuts(cuts, 50, 600)).toBe(50);
  expect(startOutsideCuts(cuts, 150, 600)).toBe(200);
  expect(startOutsideCuts([cut(1, 0, 10), cut(2, 10, 20)], 0, 600)).toBe(20);
  expect(startOutsideCuts([cut(1, 500, 600)], 550, 600)).toBe(550);
});

describe("skipping", () => {
  it("counts only what isn't cut, either way", () => {
    expect(skipOverCuts(cuts, 95, 10)).toBe(205);
    expect(skipOverCuts(cuts, 205, -10)).toBe(95);
    expect(skipOverCuts(cuts, 50, 10)).toBe(60);
    expect(skipOverCuts(cuts, 60, -10)).toBe(50);
    expect(skipOverCuts(cuts, 95, 120)).toBe(325);
    expect(skipOverCuts(cuts, 325, -120)).toBe(95);
  });
  it("gets back past a cut from right after it", () => {
    expect(skipOverCuts(cuts, 200, -10)).toBe(90);
    expect(skipOverCuts([cut(1, 0, 30)], 32, -10)).toBe(0);
  });
});

it("reads and writes times", () => {
  expect(formatEdge(250)).toBe("4:10");
  expect(formatEdge(250.5)).toBe("4:10.5");
  expect(parseEdge("4:10.5")).toBe(250.5);
  expect(parseEdge("1:02:03")).toBe(3723);
  expect(parseEdge("90")).toBe(90);
  for (const bad of ["", "a", "1:", "1.5:20", "1:2:3:4", "-5"]) expect(parseEdge(bad)).toBeNull();
});
