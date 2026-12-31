// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CLOSED, type DesktopBridge, type NowPlaying, type ShellState } from "@/lib/desktopBridge";
import { CompanionPage, arrived, timeLeft } from "./CompanionPage";

const OPEN: ShellState = { ...CLOSED, open: true, newDrops: 2 };
const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
const PLAYING: NowPlaying = {
  id: 1,
  title: "Halfway There",
  thumbnailFile: null,
  position: 65,
  duration: 3600,
  paused: false,
  muted: false,
  volume: 0.8,
  hasNext: false,
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  delete window.arcDesktop;
  document.documentElement.removeAttribute("data-discreet");
  document.documentElement.removeAttribute("data-discreet-text");
});

const PROGRESS = {
  hidden: false,
  sin: 900,
  rank: { index: 1, name: "Tempted", min: 500, next: null },
  season: { key: "2026-q4", number: 1, name: "Velvet", start: "", end: "", sin: 900, level: 4, levelSin: 150, perLevel: 300, maxLevel: 30 },
};

function setup(initial: ShellState | null, options: { playing?: NowPlaying } = {}) {
  let pushState: (state: ShellState) => void = () => {};
  let pushPlaying: (state: NowPlaying | null) => void = () => {};
  const bridge: DesktopBridge = {
    touchId: vi.fn(async () => null),
    reportState: vi.fn(),
    shellState: vi.fn(async () => initial ?? CLOSED),
    onShellState: (callback) => {
      pushState = callback;
      return () => {};
    },
    nowPlaying: vi.fn(async () => options.playing ?? null),
    onNowPlaying: (callback) => {
      pushPlaying = callback;
      return () => {};
    },
    openInMain: vi.fn(),
    showMain: vi.fn(),
    command: vi.fn(),
    panic: vi.fn(),
  };
  if (initial) window.arcDesktop = bridge;

  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/continue-watching") {
      return Response.json({
        items: [
          { id: 1, title: "Halfway There", durationSeconds: 3600, lastPositionSeconds: 1800 },
          { id: 2, title: "Nearly Done", durationSeconds: 1200, lastPositionSeconds: 1170 },
        ],
      });
    }
    if (url === "/api/following/summary") return Response.json({ newCount: 2, newestAt: null, days: 7 });
    if (url.startsWith("/api/following/feed")) {
      return Response.json({
        items: [
          { id: 5, title: "Fresh Arrival", durationSeconds: 900, createdAt: hoursAgo(2) },
          { id: 6, title: "Long Ago", durationSeconds: 900, createdAt: hoursAgo(24 * 30) },
          // Already started: it's under Resume, so not here too.
          { id: 2, title: "Nearly Done", durationSeconds: 1200, lastPositionSeconds: 1170, createdAt: hoursAgo(3) },
        ],
        page: 1,
        hasMore: false,
      });
    }
    if (url.startsWith("/api/search/suggestions")) {
      return Response.json({
        performers: [{ id: 9, name: "Some Performer", hasImage: false, hasBanner: false, representativeItemId: null, imagePositionX: 50, imagePositionY: 50, imageScale: 1, videoCount: 3 }],
        studios: [],
        items: [],
      });
    }
    if (url === "/api/progress") return Response.json(PROGRESS);
    if (url.startsWith("/api/quests")) {
      return Response.json({ quests: [{ id: "a", completedAt: "x" }, { id: "b", completedAt: null }], fresh: [], weeksCleared: 0 });
    }
    if (url.startsWith("/api/muse")) {
      return Response.json({ muse: { line: "All week long.", best: [], performer: { id: 3, name: "The Muse", hasImage: false, hasBanner: false, followed: true } } });
    }
    if (url === "/api/inbox/count") return Response.json({ count: 12 });
    if (url === "/api/scan/latest") return Response.json({ job: null, artworkPending: 0 });
    if (url.endsWith("/watched") && init?.method === "PUT") return Response.json({ ok: true });
    return Response.json({});
  });
  vi.stubGlobal("fetch", fetchMock);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <CompanionPage />
    </QueryClientProvider>,
  );
  return {
    bridge,
    fetchMock,
    push: (state: ShellState) => act(() => pushState(state)),
    play: (state: NowPlaying | null) => act(() => pushPlaying(state)),
  };
}

describe("CompanionPage", () => {
  it("says where it lives when opened outside the Mac app", () => {
    const { fetchMock } = setup(null);
    expect(screen.getByText("This panel lives in the Mac app's menu bar.")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows only a way in, and fetches nothing, until the main window reports open", async () => {
    const { bridge, fetchMock } = setup(CLOSED);
    expect(await screen.findByText("Open Arc Light to unlock.")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
    await userEvent.setup().click(screen.getByRole("button", { name: "Open Arc Light" }));
    expect(bridge.showMain).toHaveBeenCalled();
  });

  it("says Focus instead while the main window is disguised", async () => {
    localStorage.setItem("arclight:mac-screen", "focus");
    setup(CLOSED);
    expect(await screen.findByText("Open Focus to unlock.")).toBeInTheDocument();
    localStorage.removeItem("arclight:mac-screen");
  });

  it("lists what to resume and this week's drops once each, and resumes in the main window", async () => {
    const { bridge } = setup(OPEN);
    expect(await screen.findByText("Halfway There")).toBeInTheDocument();
    expect(screen.getByText("30 min left")).toBeInTheDocument();
    expect(await screen.findByText("Fresh Arrival")).toBeInTheDocument();
    // Older than the bell's week: not a new drop.
    expect(screen.queryByText("Long Ago")).not.toBeInTheDocument();
    // Started, so only under Resume.
    expect(screen.getAllByText("Nearly Done")).toHaveLength(1);

    await userEvent.setup().click(screen.getByText("Halfway There"));
    expect(bridge.openInMain).toHaveBeenCalledWith("/watch/1?autoplay=true&resume=true");
  });

  it("drops everything it showed when the main window locks", async () => {
    const { push } = setup(OPEN, { playing: PLAYING });
    expect(await screen.findByText("Resume")).toBeInTheDocument();
    expect(await screen.findByText("Now playing")).toBeInTheDocument();
    push(CLOSED);
    expect(screen.queryByText("Halfway There")).not.toBeInTheDocument();
    expect(screen.queryByText("Now playing")).not.toBeInTheDocument();
    expect(screen.getByText("Open Arc Light to unlock.")).toBeInTheDocument();
  });

  it("searches as you type and runs the search in the main window on Enter", async () => {
    const { bridge } = setup(OPEN);
    const user = userEvent.setup();
    await user.type(await screen.findByRole("textbox", { name: "Search" }), "some");
    await user.click(await screen.findByText("Some Performer"));
    expect(bridge.openInMain).toHaveBeenCalledWith("/performer/9");
    await user.type(screen.getByRole("textbox", { name: "Search" }), "{Enter}");
    expect(bridge.openInMain).toHaveBeenCalledWith("/browse?q=some");
  });

  it("drives what's playing in the main window", async () => {
    const { bridge, play } = setup(OPEN, { playing: PLAYING });
    const user = userEvent.setup();
    expect(await screen.findByText("Now playing")).toBeInTheDocument();
    expect(screen.getByText("1:05 / 1:00:00")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Pause" }));
    await user.click(screen.getByRole("button", { name: "Forward 10 seconds" }));
    await user.click(screen.getByRole("button", { name: "Mark it hot" }));
    expect(bridge.command).toHaveBeenCalledWith({ type: "toggle-play" });
    expect(bridge.command).toHaveBeenCalledWith({ type: "skip-forward" });
    expect(bridge.command).toHaveBeenCalledWith({ type: "fire" });
    // Nothing queued: no next.
    expect(screen.getByRole("button", { name: "Next in queue" })).toBeDisabled();
    fireEvent.change(screen.getByRole("slider", { name: "Volume" }), { target: { value: "0.4" } });
    expect(bridge.command).toHaveBeenCalledWith({ type: "volume", value: 0.4 });

    play({ ...PLAYING, paused: true, hasNext: true });
    expect(await screen.findByText("Paused")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Next in queue" })).toBeEnabled();
    play(null);
    expect(screen.queryByText("Paused")).not.toBeInTheDocument();
  });

  it("offers more on right-click: the queue, and marking watched", async () => {
    const { bridge, fetchMock } = setup(OPEN);
    const user = userEvent.setup();
    fireEvent.contextMenu(await screen.findByText("Fresh Arrival"));
    expect(screen.queryByRole("menuitem", { name: "Resume" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("menuitem", { name: "Add to queue" }));
    expect(bridge.command).toHaveBeenCalledWith({
      type: "queue-add",
      item: { id: 5, title: "Fresh Arrival", thumbnailFile: null, durationSeconds: 900 },
    });

    fireEvent.contextMenu(screen.getByText("Halfway There"));
    await user.click(await screen.findByRole("menuitem", { name: "Mark watched" }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith("/api/media-items/1/watched", expect.objectContaining({ method: "PUT" })),
    );
  });

  it("walks its rows with the arrow keys", async () => {
    setup(OPEN);
    const search = await screen.findByRole("textbox", { name: "Search" });
    await screen.findByText("Halfway There");
    search.focus();
    const user = userEvent.setup();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("button", { name: /The Muse/ })).toHaveFocus();
    await user.keyboard("{ArrowUp}");
    expect(search).toHaveFocus();
  });

  it("shows the muse, pins, rank, quests and the Inbox for the owner", async () => {
    setup({ ...OPEN, isOwner: true, pins: [{ id: 4, name: "Pinned Person" }] });
    expect(await screen.findByText("The Muse")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Pinned Person" })).toBeInTheDocument();
    expect(screen.getByText("Pinned")).toBeInTheDocument();
    expect(await screen.findByText("Tempted")).toBeInTheDocument();
    expect(await screen.findByText("1/2")).toBeInTheDocument();
    expect(await screen.findByText("12")).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: /Scan now/ }));
    expect(window.arcDesktop?.command).toHaveBeenCalledWith({ type: "scan" });
  });

  it("keeps the rank's name and the Inbox out of sight when it should", async () => {
    const { fetchMock } = setup({ ...OPEN, discreet: true, isOwner: false });
    expect(await screen.findByText("Level 4")).toBeInTheDocument();
    expect(screen.queryByText("Tempted")).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith("/api/inbox/count", undefined);
  });

  it("switches discreet mode and private viewing in the main window, and panics", async () => {
    const { bridge } = setup({ ...OPEN, privateViewing: true });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Turn on discreet mode" }));
    expect(bridge.command).toHaveBeenCalledWith({ type: "discreet" });
    const ghost = screen.getByRole("button", { name: "Private viewing is on: turn it off" });
    expect(ghost).toHaveAttribute("aria-pressed", "true");
    await user.click(ghost);
    expect(bridge.command).toHaveBeenCalledWith({ type: "private-viewing" });
    await user.click(screen.getByRole("button", { name: "Panic" }));
    expect(bridge.panic).toHaveBeenCalled();
  });

  it("blurs as the main window does in discreet mode", async () => {
    setup({ ...OPEN, discreet: true, discreetText: true, discreetBlur: "20px" });
    await waitFor(() => expect(document.documentElement).toHaveAttribute("data-discreet", "true"));
    expect(document.documentElement).toHaveAttribute("data-discreet-text", "true");
    expect(document.documentElement.style.getPropertyValue("--discreet-blur")).toBe("20px");
  });
});

describe("timeLeft and arrived", () => {
  it("reads naturally", () => {
    expect(timeLeft({ id: 1, title: "", durationSeconds: 5400, lastPositionSeconds: 600 })).toBe("1 h 20 min left");
    expect(timeLeft({ id: 1, title: "", durationSeconds: null, lastPositionSeconds: 300 })).toBe("5 min in");
    const now = Date.parse("2026-12-19T12:00:00Z");
    expect(arrived("2026-12-19T08:00:00Z", now)).toBe("Arrived today");
    expect(arrived("2026-12-18T08:00:00Z", now)).toBe("Arrived yesterday");
    expect(arrived("2026-12-15T08:00:00Z", now)).toBe("Arrived 4 days ago");
  });
});
