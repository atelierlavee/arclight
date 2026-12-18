// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FireMarkList } from "./FireMarkList";

vi.mock("@/lib/useMediaQuery", () => ({ useMediaQuery: () => false }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderList(onJump = vi.fn()) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  render(
    <QueryClientProvider client={client}>
      <FireMarkList
        itemId={3}
        marks={[
          { id: 9, positionSeconds: 200, createdAt: "2026-01-01T00:00:00.000Z" },
          { id: 7, positionSeconds: 83, createdAt: "2026-01-01T00:00:00.000Z" },
        ]}
        onJump={onJump}
      />
    </QueryClientProvider>,
  );
  return client;
}

describe("fire mark list", () => {
  it("lists marks in playback order and jumps to one", async () => {
    vi.stubGlobal("fetch", vi.fn());
    const onJump = vi.fn();
    const client = renderList(onJump);
    const times = screen.getAllByTitle("Play from here").map((button) => button.textContent);
    expect(times).toEqual(["1:23", "3:20"]);

    await userEvent.setup().click(screen.getByRole("button", { name: "1:23" }));
    expect(onJump).toHaveBeenCalledWith(83);
    client.clear();
  });

  it("removes a mark", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true }) });
    vi.stubGlobal("fetch", fetchMock);
    const client = renderList();

    await userEvent.setup().click(screen.getByRole("button", { name: "Remove mark at 1:23" }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith("/api/fire-marks/7", expect.objectContaining({ method: "DELETE" })),
    );
    client.clear();
  });
});
