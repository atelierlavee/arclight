// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const appearance = vi.hoisted(() => ({ discreet: false, hoverPreview: true }));
vi.mock("@/lib/appearance", () => ({ useAppearance: () => appearance }));

import { SizzleReel } from "./SizzleReel";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  appearance.discreet = false;
});

function renderReel(items: { id: number; title: string }[]) {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ items })));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <SizzleReel performerId={1} name="Pat" />
    </QueryClientProvider>,
  );
}

describe("SizzleReel", () => {
  it("cuts from one scene to the next", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderReel([
      { id: 1, title: "First" },
      { id: 2, title: "Second" },
    ]);
    expect(await screen.findByRole("button", { name: "Play First" })).toBeInTheDocument();
    await act(async () => {
      vi.advanceTimersByTime(6100);
    });
    expect(screen.getByRole("button", { name: "Play Second" })).toBeInTheDocument();
  });

  it("isn't shown for a single scene", async () => {
    renderReel([{ id: 1, title: "Only" }]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole("region", { name: /sizzle reel/i })).toBeNull();
  });

  it("stays out of discreet mode", async () => {
    appearance.discreet = true;
    renderReel([
      { id: 1, title: "First" },
      { id: 2, title: "Second" },
    ]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole("button", { name: /play/i })).toBeNull();
  });
});
