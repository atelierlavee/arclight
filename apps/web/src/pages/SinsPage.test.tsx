// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Progress } from "@/lib/progressApi";
import { SinsPage } from "./SinsPage";

vi.mock("@/components/AppShell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/YouTabs", () => ({ YouTabs: () => null }));
// Each draws from its own query; this file is about the game half.
vi.mock("./sins/History", () => ({ History: () => null }));
// No router in this test: the page only reads the hash from it.
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  useRouterState: () => "",
}));
vi.mock("@/lib/questsApi", async (original) => ({
  ...(await original<typeof import("@/lib/questsApi")>()),
  useQuests: () => ({ data: undefined }),
}));
const appearance = vi.hoisted(() => ({ discreet: false }));
vi.mock("@/lib/appearance", () => ({ useAppearance: () => appearance }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  appearance.discreet = false;
});

const progress: Progress = {
  hidden: false,
  sin: 4200,
  rank: { index: 3, name: "Devoted", min: 4000, next: { name: "Obsessed", min: 8000 } },
  season: {
    key: "2026-Q4",
    number: 1,
    name: "Velvet",
    start: "2026-10-01T00:00:00.000Z",
    end: "2027-01-01T00:00:00.000Z",
    sin: 1250,
    level: 5,
    levelSin: 50,
    perLevel: 300,
    maxLevel: 30,
  },
  challenges: [
    { id: "fresh-arrivals", title: "Fresh arrivals", description: "Watch 15 videos added to your library this season.", goal: 15, progress: 4, done: false },
    { id: "encore", title: "Encore", description: "Go back to 5 videos you'd already watched before the season began.", goal: 5, progress: 5, done: true },
  ],
  rewards: [
    { id: "finish-oxblood", kind: "finish", name: "Oxblood", level: 3, description: "A deep, dried-blood red accent.", unlockedAt: "2026-12-01T00:00:00Z" },
    { id: "finish-neon-rose", kind: "finish", name: "Neon rose", level: 10, description: "A pink too loud for daylight.", unlockedAt: null },
  ],
  finish: null,
  flair: null,
  history: [],
  announcements: { reveal: null, rankUp: null, levelUp: null, unlocks: [] },
};

function renderPage(body: unknown) {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json(body)));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <SinsPage />
    </QueryClientProvider>,
  );
}

describe("SinsPage", () => {
  it("shows the rank, the season's track, trials and rewards", async () => {
    renderPage(progress);
    expect(await screen.findByRole("heading", { name: "Devoted." })).toBeInTheDocument();
    expect(screen.getByText(/^Season 1: Velvet/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Level 5 of 30" })).toBeInTheDocument();
    expect(screen.getByText("Obsessed")).toBeInTheDocument();
    expect(screen.getByText("Fresh arrivals")).toBeInTheDocument();
    expect(screen.getByText("1 of 2 conquered")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Neon rose: opens at season level 10/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Oxblood: .*Click to wear it/ })).toBeEnabled();
  });

  it("never names the rank in discreet mode", async () => {
    appearance.discreet = true;
    renderPage(progress);
    expect(await screen.findByRole("heading", { name: "Rank 4." })).toBeInTheDocument();
    expect(screen.queryByText(/Devoted/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Obsessed/)).not.toBeInTheDocument();
  });

  it("shows a decoy session nothing", async () => {
    renderPage({ hidden: true });
    expect(await screen.findByText("Nothing here yet.")).toBeInTheDocument();
    expect(screen.queryByText(/Level/)).not.toBeInTheDocument();
  });
});
