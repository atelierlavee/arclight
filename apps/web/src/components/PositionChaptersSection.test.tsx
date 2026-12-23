// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchPositionStatus, type PositionStatus } from "@/lib/aiApi";
import { PositionChaptersSection } from "./PositionChaptersSection";

vi.mock("@/lib/aiApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/aiApi")>()),
  fetchPositionStatus: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const wrap = (node: React.ReactNode) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
};

const status = (over: Partial<PositionStatus> = {}): PositionStatus => ({
  chapteredVideos: 47,
  needed: 30,
  checkedAt: "2026-12-23T00:00:00.000Z",
  positions: [
    { name: "Missionary", precision: 0.84, examples: 400, videos: 34, recognised: true },
    { name: "Reverse Cowgirl", precision: 0.41, examples: 300, videos: 30, recognised: false },
  ],
  ...over,
});

describe("Position chapters in Settings", () => {
  it("says what it recognises and how often it's right", async () => {
    vi.mocked(fetchPositionStatus).mockResolvedValue(status());
    wrap(<PositionChaptersSection />);
    expect(await screen.findByText("Recognises 1 position from 47 chaptered videos.")).toBeTruthy();
    expect(screen.getByText("84% right")).toBeTruthy();
    expect(screen.getByText("not named yet")).toBeTruthy();
  });

  it("says how many chaptered videos it still needs", async () => {
    vi.mocked(fetchPositionStatus).mockResolvedValue(status({ chapteredVideos: 12, checkedAt: null, positions: [] }));
    wrap(<PositionChaptersSection />);
    expect(await screen.findByText(/once 30 are indexed; 12 so far/)).toBeTruthy();
  });

  it("is hidden when visual search is off", async () => {
    vi.mocked(fetchPositionStatus).mockResolvedValue(null);
    const { container } = wrap(<PositionChaptersSection />);
    await vi.waitFor(() => expect(fetchPositionStatus).toHaveBeenCalled());
    expect(container.textContent).toBe("");
  });
});
