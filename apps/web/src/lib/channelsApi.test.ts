// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { guideBlock, guideStart, nextSleep, remainingLabel, stepChannel, type Channel } from "./channelsApi";

const channel = (key: string, number: number): Channel => ({
  key,
  number,
  label: key,
  kind: "mix",
  count: 1,
  now: { id: number, title: "", thumbnailFile: null, remainingSeconds: 0 },
  schedule: [],
});

describe("stepChannel", () => {
  const dial = [channel("a", 1), channel("b", 2), channel("c", 3)];
  it("moves along the dial and wraps both ways", () => {
    expect(stepChannel(dial, "a", 1)?.key).toBe("b");
    expect(stepChannel(dial, "c", 1)?.key).toBe("a");
    expect(stepChannel(dial, "a", -1)?.key).toBe("c");
  });
  it("goes to the first or last from a channel off the dial", () => {
    expect(stepChannel(dial, "performer-9", 1)?.key).toBe("a");
    expect(stepChannel(dial, "performer-9", -1)?.key).toBe("c");
    expect(stepChannel([], "a", 1)).toBeNull();
  });
});

describe("remainingLabel", () => {
  it("rounds to minutes and hours", () => {
    expect(remainingLabel(30)).toBe("Ending");
    expect(remainingLabel(48 * 60 + 10)).toBe("48 min left");
    expect(remainingLabel(95 * 60)).toBe("1 h 35 min left");
  });
});

describe("the guide", () => {
  const half = 30 * 60 * 1000;
  it("starts on the half hour", () => {
    expect(guideStart(10 * half + 1234)).toBe(10 * half);
  });
  it("places a programme on the row, cut to the window", () => {
    const span = 4 * half;
    expect(guideBlock(half, 30 * 60, 0, span)).toEqual({ left: 25, width: 25 });
    // Began before the window: only the part inside it.
    expect(guideBlock(-half, 60 * 60, 0, span)).toEqual({ left: 0, width: 25 });
    // Runs past the end.
    expect(guideBlock(3 * half, 60 * 60, 0, span)).toEqual({ left: 75, width: 25 });
    expect(guideBlock(5 * half, 60, 0, span)).toBeNull();
  });
});

describe("nextSleep", () => {
  it("steps up through the settings, then off", () => {
    expect(nextSleep(null)).toBe(15);
    expect(nextSleep(15)).toBe(30);
    expect(nextSleep(20)).toBe(30);
    expect(nextSleep(60)).toBe(90);
    expect(nextSleep(90)).toBeNull();
  });
});
