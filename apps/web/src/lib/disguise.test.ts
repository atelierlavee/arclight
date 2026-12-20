// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { disguiseFor, fromTabLook, readDisguise, syncDisguise } from "./disguise";
import { useNeutralTab } from "./autoLock";

const icon = () => document.querySelector<HTMLLinkElement>("link[rel='icon']")!;
const setVisibility = (state: "visible" | "hidden") => {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  document.dispatchEvent(new Event("visibilitychange"));
};

beforeEach(() => {
  document.head.innerHTML = '<link rel="icon" type="image/svg+xml" href="/favicon.svg" />';
  document.title = "Arc Light";
  setVisibility("visible");
});
afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe("disguise", () => {
  it("is always Focus, even before the server has answered", () => {
    expect(readDisguise()).toMatchObject({ id: "focus", name: "Focus" });
  });

  it("takes the server's disguise: names the tab, swaps its icon, remembers it for the next load", () => {
    syncDisguise(fromTabLook({ kind: "focus" }));
    expect(document.title).toBe("Focus");
    expect(icon().getAttribute("href")).toMatch(/^data:image\/svg\+xml,/);
    // Stored as the finished title and icon, for public/disguise.js to read.
    expect(JSON.parse(localStorage.getItem("arclight:disguise")!)).toMatchObject({ id: "focus", name: "Focus" });
  });

  it("stays Focus when an older server or browser says it's off", () => {
    syncDisguise(fromTabLook(undefined));
    expect(document.title).toBe("Focus");
    expect(disguiseFor("none").id).toBe("focus");
    expect(readDisguise().id).toBe("focus");
  });

  it("reads any disguise an older build kept as Focus", () => {
    localStorage.setItem("arclight:disguise", JSON.stringify({ id: "calculator", name: "Calculator", icon: "x" }));
    syncDisguise(fromTabLook({ kind: "weather" }));
    expect(readDisguise()).toMatchObject({ id: "focus", name: "Focus" });
  });

  it("keeps the disguise on the tab while locked", () => {
    syncDisguise(fromTabLook({ kind: "focus" }));
    const { unmount } = renderHook(() => useNeutralTab(true));
    expect(document.title).toBe("Focus");
    unmount();
    expect(document.title).toBe("Focus");
  });
});
