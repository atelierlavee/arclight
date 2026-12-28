// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { logoCropStyle } from "./logoCrop";

const frame = { width: 1600, height: 900 };
const hd = { width: 1920, height: 1080 };

describe("logoCropStyle", () => {
  it("cuts the bottom strip without zooming: shorter, centred, drawn from the top", () => {
    const style = logoCropStyle({ edge: "bottom", fraction: 0.08 }, frame, hd)!;
    expect(style.width).toBe(1600);
    expect(style.height).toBeCloseTo(828);
    // Thicker bars above and below, the same each side.
    expect(style.top).toBeCloseTo(36);
    expect(style.left).toBe(0);
    expect(style.objectFit).toBe("cover");
    expect(style.objectPosition).toBe("center top");
    // Cover over a box this shape draws the picture at the same scale as
    // the uncropped picture: the width still fits exactly, nothing zoomed.
    const cover = Math.max(Number(style.width) / hd.width, Number(style.height) / hd.height);
    expect(cover).toBeCloseTo(frame.width / hd.width);
  });

  it("keeps a top crop's lower part", () => {
    const style = logoCropStyle({ edge: "top", fraction: 0.1 }, frame, hd)!;
    expect(style.objectPosition).toBe("center bottom");
    expect(style.height).toBeCloseTo(810);
  });

  it("takes a column off the side", () => {
    const style = logoCropStyle({ edge: "right", fraction: 0.05 }, frame, hd)!;
    expect(style.width).toBeCloseTo(1520);
    expect(style.height).toBe(900);
    expect(style.left).toBeCloseTo(40);
    expect(style.objectPosition).toBe("left center");
  });

  it("works inside existing letterbox bars", () => {
    // A 2.39:1 picture in a 16:9 frame already has bars above and below.
    const style = logoCropStyle({ edge: "bottom", fraction: 0.1 }, frame, { width: 1920, height: 804 })!;
    const pictureHeight = (1600 / 1920) * 804;
    expect(style.height).toBeCloseTo(pictureHeight * 0.9);
    expect(Number(style.top) * 2 + Number(style.height)).toBeCloseTo(900);
  });

  it("waits until both sizes are known", () => {
    expect(logoCropStyle({ edge: "bottom", fraction: 0.08 }, frame, { width: 0, height: 0 })).toBeNull();
    expect(logoCropStyle({ edge: "bottom", fraction: 0.08 }, { width: 0, height: 0 }, hd)).toBeNull();
  });
});
