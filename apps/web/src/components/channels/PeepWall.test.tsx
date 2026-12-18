// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const appearance = vi.hoisted(() => ({ discreet: false }));
vi.mock("@/lib/appearance", () => ({ useAppearance: () => appearance }));
const navigate = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, ...props }: { children: React.ReactNode }) => <a {...props}>{children}</a>,
  useNavigate: () => navigate,
}));

import { PeepWall } from "./PeepWall";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  navigate.mockClear();
  appearance.discreet = false;
});

function renderWall(count: number) {
  const items = Array.from({ length: count }, (_, i) => ({ id: i + 1, title: `Scene ${i + 1}` }));
  const fetchMock = vi.fn(async (_url: string) => Response.json({ items }));
  vi.stubGlobal("fetch", fetchMock);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <PeepWall />
    </QueryClientProvider>,
  );
  return fetchMock;
}

describe("PeepWall", () => {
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

  it("switches back to Channels from its own header, keeping the channel", async () => {
    renderWall(30);
    const wall = screen.getByRole("button", { name: "Wall" });
    expect(wall).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Channels" }));
    const call = navigate.mock.calls[0][0] as {
      to: string;
      replace: boolean;
      search: (prev: { c?: string; view?: string }) => unknown;
    };
    expect(call.to).toBe("/channels");
    expect(call.replace).toBe(true);
    expect(call.search({ c: "mix", view: "wall" })).toEqual({ c: "mix", view: undefined });
  });

  it("stays dark in discreet mode, without asking for anything", () => {
    appearance.discreet = true;
    const fetchMock = renderWall(30);
    expect(screen.getByText("Every keyhole is covered.")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
