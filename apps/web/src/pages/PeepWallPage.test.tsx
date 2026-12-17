// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const appearance = vi.hoisted(() => ({ discreet: false }));
vi.mock("@/lib/appearance", () => ({ useAppearance: () => appearance }));
vi.mock("@/components/AppShell", () => ({ AppShell: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, ...props }: { children: React.ReactNode }) => <a {...props}>{children}</a>,
}));

import { PeepWallPage } from "./PeepWallPage";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  appearance.discreet = false;
});

function renderWall(count: number) {
  const items = Array.from({ length: count }, (_, i) => ({ id: i + 1, title: `Scene ${i + 1}` }));
  const fetchMock = vi.fn(async (_url: string) => Response.json({ items }));
  vi.stubGlobal("fetch", fetchMock);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <PeepWallPage />
    </QueryClientProvider>,
  );
  return fetchMock;
}

describe("PeepWallPage", () => {
  it("fills the wall with keyholes from a random draw", async () => {
    const fetchMock = renderWall(30);
    expect(await screen.findByRole("button", { name: "Play Scene 1" })).toBeInTheDocument();
    // jsdom's window is 1024 wide: a 4×3 wall.
    expect(screen.getAllByRole("button", { name: /^Play Scene/ })).toHaveLength(12);
    expect(String(fetchMock.mock.calls[0][0])).toContain("sort=random");
  });

  it("says so when there's nothing to show", async () => {
    renderWall(0);
    expect(await screen.findByText("Nothing to peep at. Yet.")).toBeInTheDocument();
  });

  it("stays dark in discreet mode, without asking for anything", () => {
    appearance.discreet = true;
    const fetchMock = renderWall(30);
    expect(screen.getByText("Every keyhole is covered.")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
