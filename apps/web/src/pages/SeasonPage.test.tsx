// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Progress } from "@/lib/progressApi";
import { SeasonPage } from "./SeasonPage";

vi.mock("@/components/AppShell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/YouTabs", () => ({ YouTabs: () => null }));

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
    { id: "new-blood", title: "New blood", description: "Watch 10 performers you'd never seen before.", goal: 10, progress: 4, unit: "count", done: false },
    { id: "marathon", title: "All night long", description: "Watch for three hours in a single day.", goal: 180, progress: 180, unit: "minutes", done: true },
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
      <SeasonPage />
    </QueryClientProvider>,
  );
}

describe("SeasonPage", () => {
  it("shows the level, rank, trials and rewards", async () => {
    renderPage(progress);
    expect(await screen.findByRole("heading", { name: "Level 5" })).toBeInTheDocument();
    expect(screen.getByText("Season 1: Velvet")).toBeInTheDocument();
    expect(screen.getByText("Devoted")).toBeInTheDocument();
    expect(screen.getByText("3,800 more sin to become Obsessed.")).toBeInTheDocument();
    expect(screen.getByText("New blood")).toBeInTheDocument();
    expect(screen.getByText("1 of 2 conquered")).toBeInTheDocument();
    expect(screen.getByText("Level 10 · 5 to go")).toBeInTheDocument();
  });

  it("never names the rank in discreet mode", async () => {
    appearance.discreet = true;
    renderPage(progress);
    await screen.findByRole("heading", { name: "Level 5" });
    expect(screen.queryByText("Devoted")).not.toBeInTheDocument();
    expect(screen.queryByText(/Obsessed/)).not.toBeInTheDocument();
    expect(screen.getByText("Rank 4")).toBeInTheDocument();
  });

  it("shows a decoy session nothing", async () => {
    renderPage({ hidden: true });
    expect(await screen.findByText("Nothing here yet.")).toBeInTheDocument();
    expect(screen.queryByText(/Level/)).not.toBeInTheDocument();
  });
});
