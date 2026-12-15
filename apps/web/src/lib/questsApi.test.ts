// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { daysLeft, questProgressLabel, weekStart } from "./questsApi";

describe("weekStart", () => {
  it("is the Monday before, at local midnight", () => {
    const { start, week } = weekStart(new Date(2026, 11, 17, 15, 30));
    expect(week).toBe("2026-12-14");
    expect([start.getDay(), start.getHours(), start.getMinutes()]).toEqual([1, 0, 0]);
  });

  it("counts Sunday as the end of the week, not the start", () => {
    expect(weekStart(new Date(2026, 11, 20, 23, 0)).week).toBe("2026-12-14");
    expect(weekStart(new Date(2026, 11, 21, 0, 5)).week).toBe("2026-12-21");
  });

  it("crosses a month and a year", () => {
    expect(weekStart(new Date(2027, 0, 2)).week).toBe("2026-12-28");
  });
});

describe("labels", () => {
  it("says progress in the quest's own unit", () => {
    expect(questProgressLabel({ progress: 2, goal: 3, unit: "count" })).toBe("2 of 3");
    expect(questProgressLabel({ progress: 95, goal: 180, unit: "minutes" })).toBe("95 of 180 min");
  });

  it("counts the days left", () => {
    const now = new Date("2026-12-16T12:00:00Z");
    expect(daysLeft("2026-12-21T00:00:00Z", now)).toBe("5 days left");
    expect(daysLeft("2026-12-16T20:00:00Z", now)).toBe("Last day");
    expect(daysLeft(null, now)).toBeNull();
  });
});
