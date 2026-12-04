// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { customName, disguiseFor, fromTabLook, readDisguise, saveDisguise, syncDisguise } from "./disguise";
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
  syncDisguise(disguiseFor("none"));
  vi.unstubAllGlobals();
});

describe("disguise", () => {
  it("takes the server's disguise: names the tab, swaps its icon, remembers it for the next load", () => {
    syncDisguise(fromTabLook({ kind: "calculator" }));
    expect(document.title).toBe("Calculator");
    expect(icon().getAttribute("href")).toMatch(/^data:image\/svg\+xml,/);
    // Stored as the finished title and icon, for public/disguise.js to read.
    expect(JSON.parse(localStorage.getItem("arclight:disguise")!)).toMatchObject({ id: "calculator", name: "Calculator" });
  });

  it("goes back to the real name and forgets it when the server has none", () => {
    syncDisguise(disguiseFor("notes"));
    syncDisguise(fromTabLook(undefined));
    expect(document.title).toBe("Arc Light");
    expect(icon().getAttribute("href")).toBe("/favicon.svg");
    expect(localStorage.getItem("arclight:disguise")).toBeNull();
    expect(readDisguise().id).toBe("none");
  });

  it("saves to the server for the whole account", async () => {
    const fetchSpy = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", fetchSpy);
    await saveDisguise(disguiseFor("custom", "Budget 2027"));
    expect(fetchSpy).toHaveBeenCalledWith("/api/disguise", expect.objectContaining({ method: "PUT" }));
    expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).toEqual({ kind: "custom", customName: "Budget 2027" });
    expect(readDisguise().name).toBe("Budget 2027");
  });

  it("takes any name, trimmed and bounded, falling back when empty", () => {
    expect(disguiseFor("custom", "  Budget 2027 ").name).toBe("Budget 2027");
    expect(customName("x".repeat(80))).toHaveLength(40);
    expect(disguiseFor("custom", "   ").name).toBe("Notes");
  });

  it("keeps the disguise on the tab while locked", () => {
    syncDisguise(fromTabLook({ kind: "weather" }));
    const { unmount } = renderHook(() => useNeutralTab(true));
    expect(document.title).toBe("Weather");
    unmount();
    expect(document.title).toBe("Weather");
  });

  it("locks to a plain 'Notes' tab when there is no disguise", () => {
    const { unmount } = renderHook(() => useNeutralTab(true));
    expect(document.title).toBe("Notes");
    unmount();
    expect(document.title).toBe("Arc Light");
  });
});
