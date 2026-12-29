// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MomentHit } from "@/lib/visualApi";

vi.mock("../PhotoLightbox", () => ({
  PhotoLightbox: ({ photos, index }: { photos: { title: string }[]; index: number }) => <p>viewing {photos[index].title}</p>,
}));

import { FrameThumb } from "../visualRows";
import { MomentTrailBar, SimilarMoments } from "./SimilarMoments";
import { useMomentTrail } from "./useMomentTrail";

const moment = (id: number, title: string): MomentHit => ({
  id,
  title,
  atSeconds: 65,
  frame: { url: `/s/${id}.jpg`, x: 0, y: 0, width: 160, height: 90 },
  performers: [],
});

afterEach(() => vi.unstubAllGlobals());

function open(replies: (url: string) => object) {
  const urls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    urls.push(url);
    return Response.json(replies(url));
  }));
  const onPick = vi.fn();
  const onClose = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SimilarMoments itemId={3} atSeconds={42} performers={[{ id: 9, name: "Riley Reid" }]} onPick={onPick} onClose={onClose} />
    </QueryClientProvider>,
  );
  return { urls, onPick, onClose };
}

describe("the strip", () => {
  it("shows the moments, narrows to a muse, and plays the one picked", async () => {
    const { urls, onPick } = open((url) =>
      url.includes("/gallery")
        ? { albumId: null, total: 0, images: [] }
        : { moments: url.includes("performerId=9") ? [moment(2, "Hers")] : [moment(1, "Poolside"), moment(2, "Hers")], reason: null },
    );
    await screen.findByText("Poolside");
    expect(screen.queryByRole("button", { name: "Matching photos" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Riley Reid" }));
    await waitFor(() => expect(screen.queryByText("Poolside")).toBeNull());
    expect(urls).toContain("/api/media-items/3/similar-moments?t=42&performerId=9");
    fireEvent.click(await screen.findByText("Hers"));
    expect(onPick).toHaveBeenCalledWith([moment(2, "Hers")], 0);
  });

  it("offers the video's own photos when it has some, and opens one", async () => {
    open((url) =>
      url.includes("/gallery")
        ? { albumId: 4, total: 2, images: [] }
        : url.includes("matching-photos")
          ? { photos: [{ id: 70, title: "Set 12", albumId: 4, albumTitle: "Set" }], reason: null }
          : { moments: [], reason: "nothing" },
    );
    fireEvent.click(await screen.findByRole("button", { name: "Matching photos" }));
    fireEvent.click(await screen.findByRole("button", { name: "Open Set 12" }));
    expect(screen.getByText("viewing Set 12")).toBeInTheDocument();
  });

  it("says so when the video hasn't been read yet", async () => {
    open((url) => (url.includes("/gallery") ? { total: 0, images: [] } : { moments: [], reason: "notIndexed" }));
    expect(await screen.findByText(/hasn't been read yet/)).toBeInTheDocument();
  });

  it("closes on Escape without the player hearing it", () => {
    const player = vi.fn();
    window.addEventListener("keydown", player);
    const { onClose } = open(() => ({ moments: [], reason: "nothing", images: [] }));
    fireEvent.keyDown(document.body, { key: "Escape" });
    window.removeEventListener("keydown", player);
    expect(onClose).toHaveBeenCalledOnce();
    expect(player).not.toHaveBeenCalled();
  });

  it("draws frames that discreet mode blurs", () => {
    const { container } = render(<FrameThumb frame={moment(1, "x").frame!} width={100} />);
    expect(container.querySelector(".discreet-background")).not.toBeNull();
  });
});

describe("the trail", () => {
  const list = [moment(1, "a"), moment(2, "b")];

  it("lasts from one of its videos to the next, and ends on any other", () => {
    const { result } = renderHook(() => useMomentTrail());
    act(() => result.current.openStrip(12.7));
    expect(result.current.stripAt).toBe(12);
    act(() => result.current.follow(list, 0));
    expect(result.current.stripAt).toBeNull();
    act(() => result.current.videoShown(1));
    expect(result.current.trail?.index).toBe(0);
    act(() => result.current.follow(list, 1));
    act(() => result.current.videoShown(2));
    expect(result.current.trail?.index).toBe(1);
    act(() => result.current.videoShown(7));
    expect(result.current.trail).toBeNull();
  });

  it("steps either way, stopping at the ends", () => {
    const onStep = vi.fn();
    render(<MomentTrailBar trail={{ moments: list, index: 0 }} visible onStep={onStep} onEnd={vi.fn()} />);
    expect(screen.getByText("Moment 1 of 2")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Previous moment" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Next moment" }));
    expect(onStep).toHaveBeenCalledWith(1);
  });
});
