// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { VIEWPORT_MARGIN, flyoutBox } from "./hoverCard";

const VIEW = { width: 1400, height: 900 };

describe("flyoutBox", () => {
  const SIZE = { width: 320, height: 300 };

  it("sits to the right of its tile, clear of it", () => {
    const anchor = { left: 300, top: 200, width: 200, height: 300 };
    const box = flyoutBox(anchor, VIEW, SIZE);
    expect(box.side).toBe("right");
    expect(box.left).toBeGreaterThanOrEqual(anchor.left + anchor.width);
  });

  it("flips left for a tile in the last column", () => {
    const anchor = { left: 1150, top: 200, width: 200, height: 300 };
    const box = flyoutBox(anchor, VIEW, SIZE);
    expect(box.side).toBe("left");
    expect(box.left + SIZE.width).toBeLessThanOrEqual(anchor.left);
  });

  it("never covers the tile it belongs to", () => {
    for (const left of [0, 300, 700, 1150]) {
      const anchor = { left, top: 200, width: 200, height: 300 };
      const box = flyoutBox(anchor, VIEW, SIZE);
      const overlaps =
        box.left < anchor.left + anchor.width && box.left + SIZE.width > anchor.left;
      expect(overlaps, `tile at ${left}px was covered`).toBe(false);
    }
  });

  it("centres on the tile vertically and stays on screen", () => {
    const box = flyoutBox({ left: 300, top: 300, width: 200, height: 300 }, VIEW, SIZE);
    expect(box.top + SIZE.height / 2).toBeCloseTo(450, 0);

    for (const top of [0, 860]) {
      const clamped = flyoutBox({ left: 300, top, width: 200, height: 300 }, VIEW, SIZE);
      expect(clamped.top).toBeGreaterThanOrEqual(VIEWPORT_MARGIN);
      expect(clamped.top + SIZE.height).toBeLessThanOrEqual(VIEW.height);
    }
  });

  it("keeps the caret on the card's edge even when clamped away from the tile", () => {
    for (const top of [0, 300, 860]) {
      const box = flyoutBox({ left: 300, top, width: 200, height: 300 }, VIEW, SIZE);
      expect(box.caretTop).toBeGreaterThan(0);
      expect(box.caretTop).toBeLessThan(SIZE.height);
    }
  });
});
