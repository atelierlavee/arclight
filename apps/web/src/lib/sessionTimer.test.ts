// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { beforeEach, describe, expect, it } from "vitest";
import { addMinutes, AWAY_MS, isTimeUp, leftMs, readSession, startSession, tick, writeAsks } from "./sessionTimer";

const using = { watching: false, active: true };
const watching = { watching: true, active: false };
const idle = { watching: false, active: false };
let now: number;

/** Seconds going by, one tick each. */
function pass(seconds: number, how = using) {
  for (let i = 0; i < seconds; i++) tick((now += 1000), how);
}

beforeEach(() => {
  localStorage.clear();
  now = new Date(2026, 11, 29, 12).getTime();
});

describe("session timer", () => {
  it("asks on opening, and not again on a reload", () => {
    tick(now, using);
    expect(readSession()?.asking).toBe(true);
    startSession(30);
    pass(5);
    expect(readSession()).toMatchObject({ asking: false, usedMs: 5000 });
  });

  it("doesn't ask when told not to", () => {
    writeAsks(false);
    tick(now, using);
    expect(readSession()?.asking).toBe(false);
  });

  it("counts only while in use, and never a gap", () => {
    tick(now, using);
    startSession(15);
    pass(10, watching);
    pass(300, idle);
    pass(1);
    // The first tick back adds two seconds at most, not the five minutes away.
    expect(readSession()?.usedMs).toBe(12_000);
  });

  it("isn't counted twice by two tabs", () => {
    tick(now, using);
    startSession(15);
    for (let i = 0; i < 10; i++) {
      tick((now += 500), using);
      tick((now += 500), using);
    }
    expect(readSession()?.usedMs).toBe(10_000);
  });

  it("runs out, stops counting, and takes more time as extended", () => {
    tick(now, using);
    startSession(1);
    pass(70);
    expect(isTimeUp(readSession())).toBe(true);
    expect(readSession()?.usedMs).toBe(60_000);
    addMinutes(5);
    expect(leftMs(readSession())).toBe(300_000);
    expect(readSession()?.extended).toBe(true);
  });

  it("more time taken early still counts as stopping on time", () => {
    tick(now, using);
    startSession(15);
    addMinutes(5);
    expect(leftMs(readSession())).toBe(20 * 60_000);
    expect(readSession()?.extended).toBe(false);
  });

  it("drops the timer after half an hour away and asks again", () => {
    tick(now, using);
    startSession(60);
    pass(10);
    now += AWAY_MS + 1000;
    tick(now, idle);
    expect(leftMs(readSession())).toBeNull();
    tick((now += 1000), using);
    expect(readSession()?.asking).toBe(true);
    // The day's total carries on.
    expect(readSession()?.browsedMs).toBe(10_000);
  });

  it("keeps watching apart, and starts each day at nothing", () => {
    now = new Date(2026, 11, 29, 23, 59, 50).getTime();
    tick(now, using);
    startSession(null);
    pass(4, watching);
    pass(3);
    expect(readSession()).toMatchObject({ watchedMs: 4000, browsedMs: 3000 });
    pass(5);
    expect(readSession()).toMatchObject({ day: "2026-12-30", watchedMs: 0, browsedMs: 3000 });
  });
});
