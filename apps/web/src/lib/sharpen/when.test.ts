// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { drawnSize, PaceMeter, sharpenState } from "./when";

const base = {
  setting: true,
  supported: true,
  tooSlow: false,
  elsewhere: false,
  subtitles: false,
  video: { width: 854, height: 480 },
  shown: { width: 1920, height: 1080 },
};

it("sharpens a low-res video shown larger than it is, and says why it doesn't otherwise", () => {
  expect(sharpenState(base)).toBe("on");
  expect(sharpenState({ ...base, video: { width: 1280, height: 720 } })).toBe("on");
  // Upright 720p, by its short side.
  expect(sharpenState({ ...base, video: { width: 720, height: 1280 }, shown: { width: 1215, height: 2160 } })).toBe("on");
  expect(sharpenState({ ...base, video: { width: 1920, height: 1080 } })).toBe("hd");
  expect(sharpenState({ ...base, shown: { width: 854, height: 480 } })).toBe("small");
  expect(sharpenState({ ...base, video: null })).toBe("small");
  expect(sharpenState({ ...base, subtitles: true })).toBe("subtitles");
  expect(sharpenState({ ...base, elsewhere: true })).toBe("elsewhere");
  expect(sharpenState({ ...base, tooSlow: true })).toBe("slow");
  expect(sharpenState({ ...base, supported: false })).toBe("unsupported");
  expect(sharpenState({ ...base, setting: false, supported: false })).toBe("off");
});

it("fits the picture whole, like the video element does", () => {
  expect(drawnSize({ width: 640, height: 480 }, { width: 1920, height: 1080 })).toEqual({ width: 1440, height: 1080 });
  // Hide logo: the box is the picture less a tenth of its height.
  expect(drawnSize({ width: 640, height: 480 }, { width: 1440, height: 972 }, "cover")).toEqual({ width: 1440, height: 1080 });
  expect(drawnSize({ width: 0, height: 0 }, { width: 100, height: 100 })).toEqual({ width: 0, height: 0 });
});

describe("keeping up", () => {
  const run = (meter: PaceMeter, step: number, frames: number, from = 0) => {
    let slow = false;
    for (let i = 1; i <= frames; i++) slow = meter.frame(from + i * step) || slow;
    return slow;
  };

  it("is fine with every frame, or the odd one missed", () => {
    expect(run(new PaceMeter(), 1, 1000)).toBe(false);
  });
  it("gives up after missing half of them for a while, not at once", () => {
    const meter = new PaceMeter();
    expect(run(meter, 2, 60)).toBe(false);
    expect(run(meter, 2, 60, 120)).toBe(true);
  });
  it("doesn't count the gap a seek leaves", () => {
    const meter = new PaceMeter();
    run(meter, 1, 30);
    meter.reset();
    expect(run(meter, 1, 300, 5000)).toBe(false);
  });
});
