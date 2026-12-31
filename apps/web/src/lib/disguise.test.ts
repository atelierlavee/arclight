// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, renderHook } from "@testing-library/react";
import script from "../../public/disguise.js?raw";
import { useCoverTab, useRealTab } from "./disguise";

const icon = () => document.querySelector("link[rel='icon']")!.getAttribute("href");
/** What public/disguise.js does as a page loads. */
const loadPage = () => {
  document.head.innerHTML = '<title>Arc Light</title><link rel="icon" type="image/svg+xml" href="/favicon.svg" />';
  new Function(script)();
};

beforeEach(loadPage);
afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("the tab", () => {
  it("is Arc Light, and Focus only while the timer is up", () => {
    expect([document.title, icon()]).toEqual(["Arc Light", "/favicon.svg"]);
    const { unmount } = renderHook(() => useCoverTab());
    expect([document.title, icon()]).toEqual(["Focus", "/focus.svg"]);
    unmount();
    expect([document.title, icon()]).toEqual(["Arc Light", "/favicon.svg"]);
    loadPage();
    expect(document.title).toBe("Arc Light");
  });

  it("opens as Focus on a reload with the timer up, until the app knows better", () => {
    renderHook(() => useCoverTab());
    loadPage();
    expect([document.title, icon()]).toEqual(["Focus", "/focus.svg"]);
    const { rerender } = renderHook(({ on }) => useRealTab(on), { initialProps: { on: false } });
    expect(document.title).toBe("Focus");
    rerender({ on: true });
    expect([document.title, icon()]).toEqual(["Arc Light", "/favicon.svg"]);
  });
});
