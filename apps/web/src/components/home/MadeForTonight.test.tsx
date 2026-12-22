// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/lib/toast";
import { dismissPick, fetchTastePicks, type TastePick } from "@/lib/tasteApi";
import { MadeForTonight } from "./MadeForTonight";

vi.mock("@/lib/tasteApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tasteApi")>()),
  fetchTastePicks: vi.fn(),
  dismissPick: vi.fn(),
  undoDismiss: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const pick = (id: number, reason: TastePick["reason"]) =>
  ({ id, title: `Scene ${id}`, itemType: "video", durationSeconds: 1200, performers: [], reason }) as unknown as TastePick;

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

describe("Made for tonight", () => {
  it("stays away until it knows you", async () => {
    vi.mocked(fetchTastePicks).mockResolvedValue({ ready: false, items: [] });
    renderRow();
    await waitFor(() => expect(fetchTastePicks).toHaveBeenCalled());
    expect(screen.queryByText("Made for tonight")).not.toBeInTheDocument();
  });

  it("shows each pick with why, opens it, and takes one away on Not for me", async () => {
    const items = [
      pick(1, { kind: "muse", name: "Ava" }),
      pick(2, { kind: "tag", name: "Outdoor" }),
      pick(3, { kind: "like", title: "Rooftop" }),
      pick(4, { kind: "picture" }),
      pick(5, { kind: "studio", name: "Velvet" }),
    ];
    // Once turned down, the server leaves it out.
    vi.mocked(fetchTastePicks)
      .mockResolvedValueOnce({ ready: true, items })
      .mockResolvedValue({ ready: true, items: items.filter((i) => i.id !== 1) });
    vi.mocked(dismissPick).mockResolvedValue();
    const onOpen = renderRow(vi.fn(), [4]);

    expect(await screen.findByText("You keep coming back to Ava")).toBeInTheDocument();
    expect(screen.getByText("Your weakness: Outdoor")).toBeInTheDocument();
    expect(screen.getByText("If Rooftop did it for you")).toBeInTheDocument();
    // What the page already leads with is left out.
    expect(screen.queryByText("Scene 4")).not.toBeInTheDocument();

    fireEvent.click(screen.getByText("Scene 2"));
    expect(onOpen).toHaveBeenCalledWith(2, false);

    fireEvent.click(screen.getByRole("button", { name: "Not for me: Scene 1" }));
    await waitFor(() => expect(screen.queryByText("Scene 1")).not.toBeInTheDocument());
    expect(dismissPick).toHaveBeenCalledWith(1, expect.anything());
    expect(await screen.findByText("Noted. Fewer like that.")).toBeInTheDocument();
  });
});
