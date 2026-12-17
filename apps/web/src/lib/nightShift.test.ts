// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import {
  intenseItemsFirst,
  isIntenseTag,
  isNightHour,
  lateHourLine,
  nightMoods,
  nightShiftActive,
} from "./nightShift";

const at = (hour: number, minute = 0) => new Date(2026, 11, 17, hour, minute);

describe("night window", () => {
  it("runs from midnight until five", () => {
    expect(isNightHour(at(0, 0))).toBe(true);
    expect(isNightHour(at(4, 59))).toBe(true);
    expect(isNightHour(at(5, 0))).toBe(false);
    expect(isNightHour(at(23, 59))).toBe(false);
  });

  it("follows the mode", () => {
    expect(nightShiftActive("auto", at(2))).toBe(true);
    expect(nightShiftActive("auto", at(14))).toBe(false);
    expect(nightShiftActive("always", at(14))).toBe(true);
    expect(nightShiftActive("off", at(2))).toBe(false);
  });

  it("names the hour only inside the window", () => {
    expect(lateHourLine(at(2, 10))).toBe("It’s 2 a.m.");
    expect(lateHourLine(at(0, 30))).toBe("It’s 12 a.m.");
    expect(lateHourLine(at(15))).toBe("It’s late.");
  });
});

describe("intensity ordering", () => {
  it("matches intense tags as whole words", () => {
    expect(isIntenseTag("Rough Sex")).toBe(true);
    expect(isIntenseTag("anal")).toBe(true);
    expect(isIntenseTag("Thorough")).toBe(false);
    expect(isIntenseTag("Brunette")).toBe(false);
  });

  it("leads with intense moods, reaching past the biggest tags", () => {
    const tags = [
      { id: 1, name: "Brunette", itemCount: 90 },
      { id: 2, name: "Blonde", itemCount: 80 },
      { id: 3, name: "Kissing", itemCount: 70 },
      { id: 4, name: "Rough", itemCount: 10 },
      { id: 5, name: "Empty anal", itemCount: 0 },
    ];
    expect(nightMoods(tags, 3).map((t) => t.id)).toEqual([4, 1, 2]);
  });

  it("puts Hardcore and Raw items first, keeping order otherwise", () => {
    const items = [
      { id: 1, kind: "glamour" },
      { id: 2, kind: "raw" },
      { id: 3 },
      { id: 4, kind: "hardcore" },
    ];
    expect(intenseItemsFirst(items).map((i) => i.id)).toEqual([2, 4, 1, 3]);
  });
});
