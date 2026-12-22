// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MapPage } from "./MapPage";

vi.mock("@/components/AppShell", () => ({
  AppShell: ({ children, subtitle, actions }: { children: React.ReactNode; subtitle?: string; actions?: React.ReactNode }) => (
    <>
      <p>{subtitle}</p>
      {actions}
      {children}
    </>
  ),
}));

// jsdom has no canvas; the map draws nothing and the controls still work.
HTMLCanvasElement.prototype.getContext = (() => null) as typeof HTMLCanvasElement.prototype.getContext;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const empty = { ready: false, building: false, builtAt: null, source: null, points: [], regions: [] };
const drawn = {
  ready: true,
  building: false,
  builtAt: "2026-12-22T10:00:00.000Z",
  source: "vectors",
  canEdit: true,
  points: [
    { id: 1, x: 100, y: 100, region: 1, title: "Villa night", thumbnailFile: null, durationSeconds: 600, watched: true, taste: 0.8 },
    { id: 2, x: 120, y: 110, region: 1, title: "Poolside", thumbnailFile: null, durationSeconds: 900, watched: false, taste: 0.4 },
    { id: 3, x: 800, y: 700, region: 2, title: "Morning light", thumbnailFile: null, durationSeconds: 1200, watched: false, taste: 0.1 },
  ],
  regions: [
    { id: 1, name: "Poolside · Villa", x: 110, y: 105, size: 2, watchedShare: 0.5, taste: 0.6 },
    { id: 2, name: "Morning", x: 800, y: 700, size: 1, watchedShare: 0, taste: 0.1 },
  ],
};

function renderWith(layout: unknown) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/map" && !init?.method) return Response.json(layout);
    if (url.startsWith("/api/map/highlight")) return Response.json({ matches: [], match: null, ids: [] });
    return Response.json({ ok: true });
  });
  vi.stubGlobal("fetch", fetchMock);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MapPage />
    </QueryClientProvider>,
  );
  return fetchMock;
}

describe("MapPage", () => {
  it("offers the owner a way to draw the map before there is one", async () => {
    const fetchMock = renderWith({ ...empty, canEdit: true });
    await userEvent.click(await screen.findByRole("button", { name: "Draw it now" }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith("/api/map/rebuild", expect.objectContaining({ method: "POST" })),
    );
  });

  it("doesn't offer anyone else a way to draw it", async () => {
    renderWith({ ...empty, canEdit: false });
    expect(await screen.findByText("No map yet")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Draw it now" })).not.toBeInTheDocument();
  });

  it("shows the map with its regions, and lets the owner rename one", async () => {
    const fetchMock = renderWith(drawn);
    expect(await screen.findByText(/3 scenes in 2 regions/)).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Your taste" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Regions · 2/ }));
    await userEvent.click(screen.getByRole("button", { name: "Rename Morning" }));
    const input = screen.getByRole("textbox", { name: "New name for Morning" });
    await userEvent.clear(input);
    await userEvent.type(input, "Early hours{Enter}");
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/map/regions/2",
        expect.objectContaining({ method: "PATCH", body: JSON.stringify({ name: "Early hours" }) }),
      ),
    );
  });

  it("finds a scene by its title", async () => {
    renderWith(drawn);
    await userEvent.type(await screen.findByRole("textbox", { name: "Find on the map" }), "vill");
    expect(await screen.findByRole("button", { name: "Villa night" })).toBeInTheDocument();
  });
});
