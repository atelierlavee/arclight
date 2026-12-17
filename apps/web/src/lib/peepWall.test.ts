// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { initialSlots, nextSwap, peepTileCount } from "./peepWall";

describe("peepTileCount", () => {
  it("gives a phone fewer tiles than a laptop", () => {
    expect(peepTileCount(390)).toEqual({ columns: 2, rows: 4 });
    expect(peepTileCount(1440)).toEqual({ columns: 4, rows: 3 });
  });
});

describe("nextSwap", () => {
  it("swaps in a video that isn't already on the wall", () => {
    const swap = nextSwap([1, 2, 3], [1, 2, 3, 4], null, () => 0);
    expect(swap).toEqual({ slot: 0, id: 4 });
  });

  it("never changes the same tile twice in a row", () => {
    for (let i = 0; i < 20; i++) {
      const swap = nextSwap([1, 2, 3], [4, 5, 6], 1, Math.random);
      expect(swap?.slot).not.toBe(1);
    }
  });

  it("has nothing to swap when everything is already showing", () => {
    expect(nextSwap([1, 2], [1, 2], null)).toBeNull();
  });
});

describe("initialSlots", () => {
  it("takes distinct ids up to the count", () => {
    expect(initialSlots([5, 5, 6, 7, 8], 3)).toEqual([5, 6, 7]);
  });
});
