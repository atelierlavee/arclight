// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchTasteLearned, resetTaste, undoDismiss, type TasteLearned } from "@/lib/tasteApi";
import { ToastProvider } from "@/lib/toast";
import { SurpriseMe } from "./SurpriseMe";
import { TasteSettingsSection } from "./TasteSettingsSection";

vi.mock("@/lib/tasteApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tasteApi")>()),
  fetchTasteLearned: vi.fn(),
  fetchTasteSurprise: vi.fn(),
  fetchMoods: vi.fn(),
  resetTaste: vi.fn(),
  undoDismiss: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const wrap = (node: React.ReactNode) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>{node}</ToastProvider>
    </QueryClientProvider>,
  );
};

const learned = (over: Partial<TasteLearned> = {}): TasteLearned => ({
  ready: true,
  signals: { rated: 12, os: 3, fired: 5, finished: 20, dismissed: 1 },
  muses: [{ id: 1, name: "Ava" }],
  tags: [{ id: 2, name: "Outdoor" }],
  studios: [],
  parts: { meaning: true, picture: true },
  dismissed: [{ id: 9, title: "Turned down", mood: null }],
  resetAt: null,
  moods: [],
  ...over,
});

describe("Your taste in Settings", () => {
  it("shows what it learned and from what, takes back a Not for me, and starts over", async () => {
    vi.mocked(fetchTasteLearned).mockResolvedValue(learned());
    vi.mocked(undoDismiss).mockResolvedValue();
    vi.mocked(resetTaste).mockResolvedValue();
    wrap(<TasteSettingsSection />);

    expect(await screen.findByText("Ava")).toBeInTheDocument();
    expect(screen.getByText("Outdoor")).toBeInTheDocument();
    expect(screen.getByText(/Learning from 12 rated, 3 with an o, 5 marked hot, 20 finished, and what's on screen/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Take back" }));
    await waitFor(() => expect(undoDismiss).toHaveBeenCalledWith(9, null));

    fireEvent.click(screen.getByRole("button", { name: "Start over…" }));
    expect(screen.getByText(/Ratings stay/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Start over" }));
    await waitFor(() => expect(resetTaste).toHaveBeenCalled());
  });

  it("says it is still learning before it knows you", async () => {
    vi.mocked(fetchTasteLearned).mockResolvedValue(learned({ ready: false, muses: [], tags: [], dismissed: [] }));
    wrap(<TasteSettingsSection />);
    expect(await screen.findByText(/Still getting to know you/)).toBeInTheDocument();
  });
});

describe("For you in Surprise me", () => {
  it("draws from your taste and says why", async () => {
    const { fetchTasteSurprise } = await import("@/lib/tasteApi");
    vi.mocked(fetchTasteSurprise).mockResolvedValue({
      ready: true,
      item: { id: 7, title: "Picked", itemType: "video", reason: { kind: "muse", name: "Ava" } } as never,
    });
    wrap(<SurpriseMe onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "For you" }));
    fireEvent.click(screen.getByRole("button", { name: "Pick something" }));
    expect(await screen.findByText("Picked")).toBeInTheDocument();
    expect(screen.getByText("You keep coming back to Ava")).toBeInTheDocument();
  });

  it("says when it doesn't know you yet", async () => {
    const { fetchTasteSurprise } = await import("@/lib/tasteApi");
    vi.mocked(fetchTasteSurprise).mockResolvedValue({ ready: false, item: null });
    wrap(<SurpriseMe onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "For you" }));
    fireEvent.click(screen.getByRole("button", { name: "Pick something" }));
    expect(await screen.findByText(/doesn.t know you yet/)).toBeInTheDocument();
  });

  it("offers the mood picker for For you, and says when nothing fits the mood", async () => {
    const { fetchTasteSurprise, fetchMoods } = await import("@/lib/tasteApi");
    const rough = { id: 3, name: "Rough", tags: [], maxMinutes: null };
    vi.mocked(fetchMoods).mockResolvedValue({ moods: [rough], active: { id: 3, name: "Rough" }, until: null });
    vi.mocked(fetchTasteSurprise).mockResolvedValue({ ready: true, item: null, mood: { id: 3, name: "Rough" } });
    wrap(<SurpriseMe onClose={() => {}} />);
    expect(screen.queryByRole("group", { name: "Tonight's mood" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "For you" }));
    expect(await screen.findByRole("button", { name: "Rough", pressed: true })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Pick something" }));
    expect(await screen.findByText("Nothing in your library fits this mood yet.")).toBeInTheDocument();
  });
});
