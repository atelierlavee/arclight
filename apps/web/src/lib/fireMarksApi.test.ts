// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { fireDensity } from "./fireMarksApi";

describe("fireDensity", () => {
  it("swells around each mark, peaking where it landed", () => {
    const density = fireDensity([{ positionSeconds: 50 }], 100, 50);
    expect(density[25]).toBe(1);
    expect(density[24]).toBeCloseTo(0.6);
    expect(density[27]).toBeCloseTo(0.25);
    expect(density[30]).toBe(0);
  });

  it("stacks marks that land together", () => {
    const density = fireDensity([{ positionSeconds: 50 }, { positionSeconds: 50 }], 100, 50);
    expect(density[25]).toBe(2);
  });

  it("is flat without a duration", () => {
    expect(fireDensity([{ positionSeconds: 5 }], 0, 10)).toEqual(new Array(10).fill(0));
  });
});
