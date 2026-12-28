// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/lib/toast";
import type { PerformerDetail } from "@/lib/performerApi";
import { MuseNote } from "./PerformerPage";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderNote(note: string | null) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  // Only the fields the note reads; the rest of the detail is irrelevant here.
  const performer = { id: 12, name: "Alice", note } as PerformerDetail;
  render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <MuseNote performer={performer} />
      </ToastProvider>
    </QueryClientProvider>,
  );
  return client;
}

describe("muse note", () => {
  it("shows this profile's note", () => {
    vi.stubGlobal("fetch", vi.fn());
    renderNote("freckles and that laugh");
    expect(screen.getByLabelText("Private note")).toHaveProperty("value", "freckles and that laugh");
  });

  it("starts collapsed, and saves on blur", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true }) });
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    renderNote(null);

    expect(screen.queryByLabelText("Private note")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Add a private note" }));
    await user.type(screen.getByLabelText("Private note"), "  the red dress scene ");
    // Nothing is sent while typing; only leaving the box saves.
    expect(fetchMock).not.toHaveBeenCalled();
    await user.tab();

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/performers/12/note");
    expect(init.method).toBe("PUT");
    expect(JSON.parse(init.body as string)).toEqual({ note: "the red dress scene" });
  });
});
