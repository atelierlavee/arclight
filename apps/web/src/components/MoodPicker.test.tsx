// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/lib/toast";
import { qk } from "@/lib/queryKeys";
import { fetchMoods, setMood, updateMood, type MoodsState } from "@/lib/tasteApi";
import { MoodPicker } from "./MoodPicker";

vi.mock("@/lib/tasteApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tasteApi")>()),
  fetchMoods: vi.fn(),
  setMood: vi.fn(),
  updateMood: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

const SLOW = { id: 1, name: "Slow & sensual", tags: [], maxMinutes: null };
const ROUGH = { id: 2, name: "Rough", tags: [{ id: 5, name: "Rough Sex" }], maxMinutes: null };

function renderPicker(state: MoodsState) {
  vi.mocked(fetchMoods).mockResolvedValue(state);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidate = vi.spyOn(client, "invalidateQueries");
  render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <MoodPicker />
      </ToastProvider>
    </QueryClientProvider>,
  );
  return { invalidate };
}

describe("MoodPicker", () => {
  it("shows Any mood and each mood, with the one on pressed", async () => {
    renderPicker({ moods: [SLOW, ROUGH], active: null, until: null });
    expect(await screen.findByRole("button", { name: "Any mood", pressed: true })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Slow & sensual", pressed: false })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Rough", pressed: false })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit moods" })).toBeInTheDocument();
  });

  it("chooses a mood, then refreshes the picks and Channels", async () => {
    const { invalidate } = renderPicker({ moods: [SLOW, ROUGH], active: null, until: null });
    const chosen = { moods: [SLOW, ROUGH], active: { id: 2, name: "Rough" }, until: "x" };
    const rough = await screen.findByRole("button", { name: "Rough" });
    vi.mocked(setMood).mockResolvedValue(chosen);
    // What the server says from now on.
    vi.mocked(fetchMoods).mockResolvedValue(chosen);
    fireEvent.click(rough);
    await waitFor(() => expect(setMood).toHaveBeenCalledWith(2));
    expect(await screen.findByRole("button", { name: "Rough", pressed: true })).toBeInTheDocument();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: qk.taste.all });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: qk.channels.all });
  });

  it("goes back to Any mood", async () => {
    renderPicker({ moods: [SLOW, ROUGH], active: { id: 1, name: "Slow & sensual" }, until: "x" });
    vi.mocked(setMood).mockResolvedValue({ moods: [SLOW, ROUGH], active: null, until: null });
    fireEvent.click(await screen.findByRole("button", { name: "Any mood", pressed: false }));
    await waitFor(() => expect(setMood).toHaveBeenCalledWith(null));
  });

  it("opens the editor", async () => {
    renderPicker({ moods: [SLOW, ROUGH], active: null, until: null });
    fireEvent.click(await screen.findByRole("button", { name: "Edit moods" }));
    expect(await screen.findByRole("dialog", { name: "Edit moods" })).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Tags for Rough" })).toHaveTextContent("Rough Sex");
  });

  it("adds a tag by name and renames a mood in the editor", async () => {
    // The editor offers the library's tags, as the filters do.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ tags: [{ id: 5, name: "Rough Sex" }, { id: 6, name: "Outdoor" }] }))),
    );
    vi.mocked(updateMood).mockResolvedValue({ moods: [SLOW, ROUGH], active: null, until: null });
    renderPicker({ moods: [SLOW, ROUGH], active: null, until: null });
    fireEvent.click(await screen.findByRole("button", { name: "Edit moods" }));
    await waitFor(() => expect(document.querySelector('option[value="Outdoor"]')).not.toBeNull());

    const add = screen.getByRole("combobox", { name: "Add a tag to Rough" });
    fireEvent.change(add, { target: { value: "outdoor" } });
    fireEvent.keyDown(add, { key: "Enter" });
    await waitFor(() => expect(updateMood).toHaveBeenCalledWith(2, { tagIds: [5, 6] }));

    const names = screen.getAllByRole("textbox", { name: "Mood name" });
    fireEvent.change(names[0], { target: { value: "Slow" } });
    fireEvent.blur(names[0]);
    await waitFor(() => expect(updateMood).toHaveBeenCalledWith(1, { name: "Slow" }));
  });
});
