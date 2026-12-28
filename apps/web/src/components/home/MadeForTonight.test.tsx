// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/lib/toast";
import { dismissPick, fetchMoods, fetchTastePicks, undoDismiss, type TastePick } from "@/lib/tasteApi";
import { MadeForTonight, moodLine, spotlightMuse } from "./MadeForTonight";

vi.mock("@/lib/tasteApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tasteApi")>()),
  fetchTastePicks: vi.fn(),
  fetchMoods: vi.fn(),
  dismissPick: vi.fn(),
  undoDismiss: vi.fn(),
}));

const ROUGH = { id: 3, name: "Rough", tags: [], maxMinutes: null };

vi.mock("@/lib/performerApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/performerApi")>()),
  fetchPerformer: vi.fn(async (id: number) => ({ id, hasImage: true, hasBanner: false, representativeItemId: null })),
}));

// The spotlight links to the muse's page; outside a router, a plain link.
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, className }: { children: React.ReactNode; className?: string }) => (
    <a href="#muse" className={className}>
      {children}
    </a>
  ),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

beforeEach(() => {
  vi.mocked(fetchMoods).mockResolvedValue({ moods: [ROUGH], active: null, until: null });
});

const AVA = { id: 7, name: "Ava" };
const MIA = { id: 8, name: "Mia" };

const pick = (id: number, reason: TastePick["reason"], performers: { id: number; name: string }[] = []) =>
  ({ id, title: `Scene ${id}`, itemType: "video", durationSeconds: 1200, performers, reason }) as unknown as TastePick;

function renderRow(onOpen = vi.fn(), skip: number[] = []) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <MadeForTonight onOpen={onOpen} preview={false} skip={skip} />
      </ToastProvider>
    </QueryClientProvider>,
  );
  return onOpen;
}

describe("spotlightMuse", () => {
  it("picks the muse named most often as the reason, then the one in most picks", () => {
    const picks = [
      pick(1, { kind: "muse", name: "Mia" }, [MIA]),
      pick(2, { kind: "muse", name: "Ava" }, [AVA]),
      pick(3, { kind: "muse", name: "Ava" }, [AVA, MIA]),
    ];
    expect(spotlightMuse(picks)).toEqual(AVA);
    expect(spotlightMuse([pick(1, { kind: "taste" }, [MIA]), pick(2, { kind: "taste" }, [MIA, AVA])])).toEqual(MIA);
    expect(spotlightMuse([pick(1, { kind: "taste" })])).toBeNull();
  });
});

describe("Made for tonight", () => {
  it("stays away until it knows you", async () => {
    vi.mocked(fetchTastePicks).mockResolvedValue({ ready: false, items: [] });
    renderRow();
    await waitFor(() => expect(fetchTastePicks).toHaveBeenCalled());
    expect(screen.queryByText("Made for tonight")).not.toBeInTheDocument();
  });

  it("builds around one muse, opens a pick, and takes one away on Not for me", async () => {
    const items = [
      pick(1, { kind: "muse", name: "Ava" }, [AVA]),
      pick(2, { kind: "muse", name: "Ava" }, [AVA]),
      pick(3, { kind: "muse", name: "Ava" }, [AVA]),
      pick(4, { kind: "muse", name: "Ava" }, [AVA]),
      pick(5, { kind: "tag", name: "Outdoor" }, [MIA]),
    ];
    // Once turned down, the server leaves it out.
    vi.mocked(fetchTastePicks)
      .mockResolvedValueOnce({ ready: true, items })
      .mockResolvedValue({ ready: true, items: items.filter((i) => i.id !== 1) });
    vi.mocked(dismissPick).mockResolvedValue({ moodId: null });
    const onOpen = renderRow(vi.fn(), [4]);

    expect(await screen.findByRole("heading", { name: "Ava" })).toBeInTheDocument();
    expect(screen.getByText("You keep coming back to")).toBeInTheDocument();
    // Hers, minus what the page already leads with, then the others saying why.
    expect(screen.getByText("Scene 1")).toBeInTheDocument();
    expect(screen.queryByText("Scene 4")).not.toBeInTheDocument();
    expect(screen.getByText("Scene 5")).toBeInTheDocument();
    expect(screen.getByText("Your weakness: Outdoor")).toBeInTheDocument();

    fireEvent.click(screen.getByText("Scene 2"));
    expect(onOpen).toHaveBeenCalledWith(2, false);

    fireEvent.click(screen.getByRole("button", { name: "Not for me: Scene 1" }));
    await waitFor(() => expect(screen.queryByText("Scene 1")).not.toBeInTheDocument());
    expect(dismissPick).toHaveBeenCalledWith(1, expect.anything());
    expect(await screen.findByText("Noted. Fewer like that.")).toBeInTheDocument();
  });

  it("tops up a muse with few picks, saying why for the others", async () => {
    const items = [
      pick(1, { kind: "muse", name: "Ava" }, [AVA]),
      pick(2, { kind: "tag", name: "Outdoor" }),
      pick(3, { kind: "like", title: "Rooftop" }),
    ];
    vi.mocked(fetchTastePicks).mockResolvedValue({ ready: true, items });
    renderRow();
    expect(await screen.findByRole("heading", { name: "Ava" })).toBeInTheDocument();
    expect(screen.getByText("Your weakness: Outdoor")).toBeInTheDocument();
    expect(screen.getByText("If Rooftop did it for you")).toBeInTheDocument();
  });

  it("follows tonight's mood, and says so when nothing fits it", async () => {
    const mood = { id: ROUGH.id, name: ROUGH.name };
    vi.mocked(fetchMoods).mockResolvedValue({ moods: [ROUGH], active: mood, until: "2026-12-29T06:00:00.000Z" });
    vi.mocked(fetchTastePicks).mockResolvedValue({ ready: true, items: [], mood });
    renderRow();
    expect(await screen.findByText("Nothing in your library fits this mood yet.")).toBeInTheDocument();
    expect(screen.getByText(moodLine(mood))).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Rough", pressed: true })).toBeInTheDocument();
  });

  it("shows even one pick in a mood, and takes a Not for me back in that mood", async () => {
    const mood = { id: ROUGH.id, name: ROUGH.name };
    vi.mocked(fetchTastePicks).mockResolvedValue({ ready: true, items: [pick(1, { kind: "tag", name: "Rough Sex" })], mood });
    vi.mocked(dismissPick).mockResolvedValue({ moodId: ROUGH.id });
    vi.mocked(undoDismiss).mockResolvedValue();
    renderRow();
    expect(await screen.findByText("Scene 1")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Not for me: Scene 1" }));
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(undoDismiss).toHaveBeenCalledWith(1, ROUGH.id));
  });
});

describe("moodLine", () => {
  it("speaks to the starters, and to a mood of your own", () => {
    expect(moodLine(null)).toMatch(/No judgement/);
    expect(moodLine({ id: 1, name: "Quickie" })).toBe("Short, sharp, and exactly enough.");
    expect(moodLine({ id: 9, name: "Late" })).toBe("Late, and nothing else. Everything here agrees.");
  });
});
