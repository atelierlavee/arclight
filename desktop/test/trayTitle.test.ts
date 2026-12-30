// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ nativeImage: {}, screen: {} }));

const { CLOSED, readShellState, trayTitle } = await import("../src/companion");

const show = { timeLeft: true, dropCount: true, disguised: false };
const open = readShellState({ open: true, discreet: false, newDrops: 3, minutesLeft: 24 });

describe("trayTitle", () => {
  it("shows the time left, then the new drops", () => {
    expect(trayTitle(open, show)).toBe("24m · 3");
    expect(trayTitle(open, { ...show, dropCount: false })).toBe("24m");
    expect(trayTitle({ ...open, minutesLeft: null }, show)).toBe("3");
  });

  it("keeps the time but not the count in discreet mode", () => {
    expect(trayTitle({ ...open, discreet: true }, show)).toBe("24m");
  });

  it("shows nothing locked or disguised", () => {
    expect(trayTitle(CLOSED, show)).toBe("");
    expect(trayTitle(open, { ...show, disguised: true })).toBe("");
  });
});
