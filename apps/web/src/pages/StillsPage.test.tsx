// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StillsPage } from "./StillsPage";

vi.mock("@/components/AppShell", () => ({
  AppShell: ({ children, subtitle }: { children: React.ReactNode; subtitle?: string }) => (
    <>
      <p>{subtitle}</p>
      {children}
    </>
  ),
}));
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  Link: ({ children }: { children: React.ReactNode }) => <a href="#">{children}</a>,
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderWith(photos: unknown[]) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.startsWith("/api/stills")) return Response.json({ photos, page: 1, pageSize: 60, hasMore: false });
    if (url.startsWith("/api/media-items/") && init?.method === "PATCH") return Response.json({ ok: true });
    return Response.json({});
  });
  vi.stubGlobal("fetch", fetchMock);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <StillsPage />
    </QueryClientProvider>,
  );
  return fetchMock;
}

describe("StillsPage", () => {
  it("explains how to fill the wall when nothing is hearted", async () => {
    renderWith([]);
    expect(await screen.findByText("Nothing pinned to the wall yet.")).toBeInTheDocument();
  });

  it("shows hearted photos and un-hearts one from the viewer", async () => {
    const fetchMock = renderWith([
      { id: 7, title: "One", thumbnailFile: null, albumId: 3, albumTitle: "Beach", isFavorite: true },
      { id: 8, title: "Two", thumbnailFile: null, albumId: 3, albumTitle: "Beach", isFavorite: true },
    ]);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Open photo 1" }));
    expect(screen.getByText("From Beach")).toBeInTheDocument();
    const heart = screen.getByRole("button", { name: "Remove from favourite stills" });
    expect(heart).toHaveAttribute("aria-pressed", "true");
    await user.click(heart);
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/media-items/7",
        expect.objectContaining({ method: "PATCH", body: JSON.stringify({ isFavorite: false }) }),
      ),
    );
    expect(screen.getByRole("button", { name: "Add to favourite stills" })).toHaveAttribute("aria-pressed", "false");
  });
});
