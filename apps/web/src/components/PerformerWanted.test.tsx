// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PerformerWanted } from "./PerformerWanted";

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  Link: ({ children, to, search }: { children: React.ReactNode; to: string; search?: Record<string, unknown> }) => (
    <a href={to} data-search={search ? JSON.stringify(search) : undefined}>
      {children}
    </a>
  ),
}));
vi.mock("@/lib/profile", () => ({ useIsOwner: () => false }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderIt(bare: boolean) {
  const fetchMock = vi.fn(async () =>
    Response.json({
      configured: true,
      linked: true,
      checkedAt: null,
      total: 3,
      owned: 1,
      missing: [
        { sceneId: "s1", title: "One", date: "2026-12-01", studio: "A", performers: [], image: null, url: "https://x/1" },
      ],
    }),
  );
  vi.stubGlobal("fetch", fetchMock);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <PerformerWanted performerId={12} bare={bare} />
    </QueryClientProvider>,
  );
  return fetchMock;
}

describe("PerformerWanted", () => {
  it.each([true, false])("links to all of Wanted and to her releases on the calendar (bare: %s)", async (bare) => {
    const fetchMock = renderIt(bare);
    expect(await screen.findByRole("link", { name: /All muses in Wanted/ })).toHaveAttribute("href", "/wanted");
    expect(screen.getByRole("link", { name: /Her releases on the calendar/ })).toHaveAttribute(
      "data-search",
      JSON.stringify({ view: "calendar", performerId: 12 }),
    );
    expect(screen.queryByText(/Everyone you're missing/)).not.toBeInTheDocument();
    // Her page shows every studio's.
    expect(fetchMock).toHaveBeenCalledWith("/api/performers/12/missing-scenes?studios=all");
  });
});
