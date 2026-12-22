// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchPerformerPhotos } from "@/lib/stillsApi";
import { PerformerPhotos } from "./PerformerPhotos";

vi.mock("@/lib/stillsApi", () => ({ fetchPerformerPhotos: vi.fn() }));
vi.mock("@/components/PhotoLightbox", () => ({
  PhotoLightbox: ({ photos, index }: { photos: { title: string }[]; index: number }) => (
    <div role="dialog">{photos[index]?.title}</div>
  ),
}));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const still = (id: number) => ({
  id,
  title: `Still ${id}`,
  thumbnailFile: null,
  albumId: 1,
  albumTitle: "Set",
  isFavorite: false,
});

function renderPhotos() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <PerformerPhotos performerId={7} name="Ava" />
    </QueryClientProvider>,
  );
}

describe("a performer's photos", () => {
  it("lays a dozen prints on the table, however many there are, and opens the one clicked", async () => {
    vi.mocked(fetchPerformerPhotos).mockResolvedValue({
      photos: Array.from({ length: 60 }, (_, i) => still(i + 1)),
      page: 1,
      pageSize: 60,
      hasMore: true,
    });
    renderPhotos();
    const prints = await screen.findAllByRole("button", { name: /^Open photo/ });
    expect(prints).toHaveLength(12);
    // Only the first page: nothing loads more just for being on the page.
    expect(fetchPerformerPhotos).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Spread them all" })).toBeInTheDocument();

    const src = prints[3].querySelector("img")!.getAttribute("src")!;
    fireEvent.click(prints[3]);
    const id = Number(/media-items\/(\d+)/.exec(src)?.[1]);
    expect(screen.getByRole("dialog")).toHaveTextContent(`Still ${id}`);
  });

  it("shows nothing when there are no photos", async () => {
    vi.mocked(fetchPerformerPhotos).mockResolvedValue({ photos: [], page: 1, pageSize: 60, hasMore: false });
    const { container } = renderPhotos();
    await vi.waitFor(() => expect(fetchPerformerPhotos).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });
});
