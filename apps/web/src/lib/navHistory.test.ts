// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { createMemoryHistory } from "@tanstack/react-router";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { trackHistory, useHistoryReach } from "./navHistory";

let stop: (() => void) | undefined;
afterEach(() => {
  stop?.();
  cleanup();
});

describe("back and forward reach", () => {
  it("knows what is behind and ahead, and forgets what's ahead on a new page", () => {
    const history = createMemoryHistory({ initialEntries: ["/"] });
    stop = trackHistory(history);
    const { result } = renderHook(() => useHistoryReach());
    expect(result.current).toEqual({ canGoBack: false, canGoForward: false });

    act(() => history.push("/performers"));
    act(() => history.push("/performer/1"));
    expect(result.current).toEqual({ canGoBack: true, canGoForward: false });

    act(() => history.back());
    expect(result.current).toEqual({ canGoBack: true, canGoForward: true });

    act(() => history.back());
    expect(result.current).toEqual({ canGoBack: false, canGoForward: true });

    act(() => history.forward());
    expect(result.current).toEqual({ canGoBack: true, canGoForward: true });

    act(() => history.push("/studios"));
    expect(result.current).toEqual({ canGoBack: true, canGoForward: false });
  });
});
