// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { lowBattery, parseBattery, restFor, type MacState } from "./busy.js";

const mac = (state: Partial<MacState>): MacState => ({ onBattery: false, percent: 80, idleMs: 60 * 60_000, ...state });

describe("background work on a Mac", () => {
  it("reads the power source and charge from pmset", () => {
    expect(
      parseBattery("Now drawing from 'Battery Power'\n -InternalBattery-0 (id=1234)\t17%; discharging; 1:02 remaining present: true\n"),
    ).toEqual({ onBattery: true, percent: 17 });
    expect(
      parseBattery("Now drawing from 'AC Power'\n -InternalBattery-0 (id=1234)\t100%; charged; 0:00 remaining present: true\n"),
    ).toEqual({ onBattery: false, percent: 100 });
    // A Mac mini has no battery to list.
    expect(parseBattery("Now drawing from 'AC Power'\n")).toEqual({ onBattery: false, percent: null });
  });

  it("waits only for a low battery, not for being unplugged or in use", () => {
    expect(lowBattery(mac({ onBattery: true, percent: 19 }))).toBe(true);
    expect(lowBattery(mac({ onBattery: true, percent: 20 }))).toBe(false);
    expect(lowBattery(mac({ onBattery: false, percent: 5 }))).toBe(false);
    expect(lowBattery(mac({ onBattery: true, percent: null }))).toBe(false);
    expect(lowBattery(mac({ idleMs: 0 }))).toBe(false);
  });

  it("rests as long as it worked while the Mac is in use or on battery, up to a limit", () => {
    expect(restFor(400, mac({ idleMs: 1_000 }))).toBe(400);
    expect(restFor(400, mac({ onBattery: true }))).toBe(400);
    expect(restFor(60_000, mac({ idleMs: 1_000 }))).toBe(10_000);
    expect(restFor(400, mac({}))).toBe(0);
    // Input can't be read: full speed, as on any other machine.
    expect(restFor(400, mac({ idleMs: null }))).toBe(0);
  });
});
