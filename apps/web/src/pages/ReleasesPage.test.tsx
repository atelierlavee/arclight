// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Calendar } from "@/lib/missingScenesApi";
import { ReleasesPage } from "./ReleasesPage";

const navigate = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  useNavigate: () => navigate,
  Link: ({ children, to, search }: { children: React.ReactNode; to: string; search?: Record<string, unknown> }) => (
    <a href={to} data-search={search ? JSON.stringify(search) : undefined}>
      {children}
    </a>
  ),
}));
vi.mock("@/components/AppShell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/PageRibbon", () => ({ PageRibbon: () => null }));

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.scrollTo = vi.fn();
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  navigate.mockReset();
});

// This month, so the scenes land in the calendar's range.
const now = new Date();
const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
const release = (id: string, title: string, sources: string[]) => ({
  sceneId: id,
  title,
  date: day,
  studio: "Studio A",
  performers: [],
  image: null,
  url: `https://stashdb.org/scenes/${id}`,
  owned: false,
  foundAt: null,
  sources,
});
const calendar: Calendar = {
  configured: true,
  following: true,
  scenes: [
    release("1", "Ava's scene", ["Ava"]),
    release("2", "Bea's scene", ["Bea"]),
    release("3", "Studio scene", ["Studio A"]),
  ],
};

function renderPage(performerId?: number) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url === "/api/stashdb/calendar") return Response.json(calendar);
      if (url === "/api/performers/12") return Response.json({ id: 12, name: "Ava" });
      // Who you follow.
      return Response.json({
        performers: [
          { id: 12, name: "Ava", hasImage: false },
          { id: 7, name: "Bea", hasImage: false },
        ],
        studios: [{ id: 3, name: "Studio A" }],
      });
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ReleasesPage performerId={performerId} />
    </QueryClientProvider>,
  );
}

describe("ReleasesPage", () => {
  it("opens narrowed to the muse in performerId, with a link to her Wanted", async () => {
    renderPage(12);
    expect(await screen.findByRole("button", { name: /From:/ })).toHaveTextContent("From:Ava");
    expect(screen.getAllByText("Ava's scene").length).toBeGreaterThan(0);
    expect(screen.queryByText("Bea's scene")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /In Wanted/ })).toHaveAttribute(
      "data-search",
      JSON.stringify({ performerId: 12 }),
    );
  });

  it("opens on everyone without one", async () => {
    renderPage();
    expect(await screen.findByRole("button", { name: /From:/ })).toHaveTextContent("Everyone");
    expect(screen.getAllByText("Bea's scene").length).toBeGreaterThan(0);
    expect(screen.queryByRole("link", { name: /In Wanted/ })).not.toBeInTheDocument();
  });

  it("writes a muse picked in From to the URL, and a studio clears it", async () => {
    renderPage();
    const from = await screen.findByRole("button", { name: /From:/ });
    // Who you follow has to be in before a name can be matched to an id.
    await screen.findAllByText("Bea's scene");
    await new Promise((resolve) => setTimeout(resolve, 0));
    const pickIn = (name: RegExp) => {
      fireEvent.click(from);
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name }));
      const { search, replace } = navigate.mock.lastCall![0];
      return { search: search({ view: "calendar", order: "added" }), replace };
    };
    expect(pickIn(/Bea/)).toEqual({ search: { view: "calendar", order: "added", performerId: 7 }, replace: true });
    expect(pickIn(/Studio A/).search.performerId).toBeUndefined();
  });
});
