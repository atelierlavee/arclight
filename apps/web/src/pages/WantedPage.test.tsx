// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LibraryWanted, PerformerWanted } from "@/lib/missingScenesApi";
import { WantedPage } from "./WantedPage";

const router = vi.hoisted(() => ({
  search: {} as { performerId?: number; allStudios?: true },
  navigate: vi.fn(),
}));
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  getRouteApi: () => ({ useSearch: () => router.search }),
  useNavigate: () => router.navigate,
  Link: ({
    children,
    to,
    search,
    params,
    className,
  }: {
    children: React.ReactNode;
    to: string;
    search?: Record<string, unknown>;
    params?: Record<string, string>;
    className?: string;
  }) => (
    <a
      href={params ? to.replace("$performerId", params.performerId) : to}
      data-search={search ? JSON.stringify(search) : undefined}
      className={className}
    >
      {children}
    </a>
  ),
}));
vi.mock("@/components/AppShell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/feed/FeedTabs", () => ({ FeedTabs: () => null }));
vi.mock("@/components/PageRibbon", () => ({ PageRibbon: () => null }));
vi.mock("@/components/HuntRing", () => ({ HuntRing: () => null }));
vi.mock("@/components/WantedHunt", () => ({ WantedHunt: () => <div>The hunt</div> }));
vi.mock("@/components/SuggestedPerformers", () => ({ SuggestedPerformers: () => <div>Suggested</div> }));
vi.mock("@/lib/profile", () => ({ useIsOwner: () => true }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  router.search = {};
  router.navigate.mockReset();
});

const scene = (id: string, title: string) => ({
  sceneId: id,
  title,
  date: "2026-12-01",
  studio: "Studio A",
  performers: ["Ava"],
  image: null,
  url: `https://stashdb.org/scenes/${id}`,
});

const library: LibraryWanted = {
  configured: true,
  checkedAt: null,
  total: 5,
  performers: [
    { performer: { id: 12, name: "Ava" }, count: 3, owned: 1, missing: [scene("a1", "Ava one")] },
    { performer: { id: 7, name: "Bea" }, count: 2, owned: 0, missing: [scene("b1", "Bea one")] },
  ],
  complete: [],
};

const hers = (titles: string[]): PerformerWanted => ({
  configured: true,
  linked: true,
  checkedAt: null,
  total: 10,
  owned: 2,
  missing: titles.map((title, i) => scene(`h${i}`, title)),
});

function renderPage() {
  const fetchMock = vi.fn(async (url: string) => {
    if (url === "/api/stashdb/missing") return Response.json(library);
    if (url.startsWith("/api/performers/12/missing-scenes"))
      return Response.json(hers(url.includes("studios=all") ? ["Ava one", "Ava two", "Ava elsewhere"] : ["Ava one", "Ava two"]));
    if (url.startsWith("/api/performers/40/missing-scenes")) return Response.json(hers(["Cara one"]));
    if (url === "/api/performers/40") return Response.json({ id: 40, name: "Cara" });
    return Response.json({ performers: [], studios: [] });
  });
  vi.stubGlobal("fetch", fetchMock);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <WantedPage />
    </QueryClientProvider>,
  );
  return fetchMock;
}

describe("WantedPage", () => {
  it("lists everyone, with Only her on each, the hunt and suggestions", async () => {
    renderPage();
    expect(await screen.findByText("Ava one")).toBeInTheDocument();
    expect(screen.getByText("Bea one")).toBeInTheDocument();
    expect(screen.getByText("The hunt")).toBeInTheDocument();
    expect(screen.getByText("Suggested")).toBeInTheDocument();
    const only = screen.getAllByRole("link", { name: /Only her/ });
    expect(only.map((link) => link.getAttribute("data-search"))).toEqual([
      JSON.stringify({ performerId: 12 }),
      JSON.stringify({ performerId: 7 }),
    ]);
  });

  it("with a muse, shows only her scenes from the studios you collect, under her heading", async () => {
    router.search = { performerId: 12 };
    const fetchMock = renderPage();
    expect(await screen.findByText("Ava two")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("2 scenes of Ava you haven't had yet");
    expect(screen.queryByText("Bea one")).not.toBeInTheDocument();
    expect(screen.queryByText("The hunt")).not.toBeInTheDocument();
    expect(screen.queryByText("Suggested")).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith("/api/performers/12/missing-scenes");
    expect(screen.getByRole("button", { name: /For:/ })).toHaveTextContent("Ava");
    expect(screen.getByRole("link", { name: /Her page/ })).toHaveAttribute("href", "/performer/12");
    expect(screen.getByRole("link", { name: /On the calendar/ })).toHaveAttribute(
      "data-search",
      JSON.stringify({ view: "calendar", performerId: 12 }),
    );
  });

  it("asks for every studio once switched, and the switch writes it to the URL", async () => {
    router.search = { performerId: 12 };
    renderPage();
    await screen.findByText("Ava two");
    fireEvent.click(screen.getByRole("radio", { name: "Every studio" }));
    expect(router.navigate).toHaveBeenCalledWith({
      to: "/wanted",
      search: { performerId: 12, allStudios: true },
      replace: true,
    });

    cleanup();
    router.search = { performerId: 12, allStudios: true };
    const fetchMock = renderPage();
    expect(await screen.findByText("Ava elsewhere")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith("/api/performers/12/missing-scenes?studios=all");
    expect(screen.getByRole("radio", { name: "Every studio" })).toHaveAttribute("aria-checked", "true");
  });

  it("names a muse you don't follow from her record", async () => {
    router.search = { performerId: 40 };
    renderPage();
    expect(await screen.findByText("Cara one")).toBeInTheDocument();
    expect(await screen.findByRole("heading", { level: 1, name: /1 scene of Cara/ })).toBeInTheDocument();
  });

  it("Everyone in For clears the muse", async () => {
    router.search = { performerId: 12 };
    renderPage();
    await screen.findByText("Ava two");
    fireEvent.click(screen.getByRole("button", { name: /For:/ }));
    const sheet = screen.getByRole("dialog", { name: "Who it's for" });
    fireEvent.click(within(sheet).getByRole("button", { name: /^Everyone/ }));
    expect(router.navigate).toHaveBeenCalledWith({ to: "/wanted", search: {} });
  });
});
