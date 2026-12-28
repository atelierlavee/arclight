// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MediaItemDetail } from "@/lib/mediaItemApi";
import { EndCard } from "./EndCard";
import { endCardVisible } from "./playerOverlays";

const updateItem = vi.hoisted(() => vi.fn(async () => ({})));
vi.mock("@/lib/mediaItemApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/mediaItemApi")>()),
  updateItem,
}));

const item = {
  id: 8,
  itemType: "video",
  title: "Late Checkout",
  rating: 3,
  oCount: 2,
  thumbnailFile: null,
} as unknown as MediaItemDetail;

const next = { id: 9, title: "Room Service", thumbnailFile: null, durationSeconds: 600 };

function renderCard(props: Partial<React.ComponentProps<typeof EndCard>> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const handlers = { onPlayNext: vi.fn(), onCountO: vi.fn(), onClose: vi.fn() };
  render(
    <QueryClientProvider client={client}>
      <EndCard item={item} next={undefined} {...handlers} {...props} />
    </QueryClientProvider>,
  );
  return handlers;
}

afterEach(() => vi.clearAllMocks());

describe("EndCard", () => {
  it("shows the current rating and saves a star tap", async () => {
    renderCard();
    expect(screen.getByRole("radio", { name: "3 stars" })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByRole("radio", { name: "5 stars" }));
    await waitFor(() => expect(updateItem).toHaveBeenCalledWith(8, { rating: 5 }));
  });

  it("counts with the o button and shows the count", () => {
    const { onCountO } = renderCard();
    const o = screen.getByRole("button", { name: "Count one (2 so far)" });
    expect(o).toHaveTextContent("2");
    fireEvent.click(o);
    expect(onCountO).toHaveBeenCalledOnce();
  });

  it("offers Up next only when something is queued", () => {
    renderCard();
    expect(screen.queryByText("Up next")).not.toBeInTheDocument();
  });

  it("plays the queued video next", () => {
    const { onPlayNext } = renderCard({ next });
    expect(screen.getByText("Room Service")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Play next/ }));
    expect(onPlayNext).toHaveBeenCalledOnce();
  });

  it("closes", () => {
    const { onClose } = renderCard();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledOnce();
  });
});

describe("when the end card shows", () => {
  const base = {
    playing: true,
    isVideo: true,
    mini: false,
    leanBack: false,
    lastStretchWithQueue: false,
    ended: false,
    closed: false,
  };

  it("shows in the last stretch with a queue, and at the end without one", () => {
    expect(endCardVisible(base)).toBe(false);
    expect(endCardVisible({ ...base, lastStretchWithQueue: true })).toBe(true);
    expect(endCardVisible({ ...base, ended: true })).toBe(true);
  });

  it("is skipped in lean-back sessions and the mini player", () => {
    expect(endCardVisible({ ...base, ended: true, leanBack: true })).toBe(false);
    expect(endCardVisible({ ...base, ended: true, mini: true })).toBe(false);
  });

  it("stays closed once closed", () => {
    expect(endCardVisible({ ...base, ended: true, closed: true })).toBe(false);
  });
});
