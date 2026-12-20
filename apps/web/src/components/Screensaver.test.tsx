// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LOCK_NOW_EVENT, SCREENSAVER_LOCKING_EVENT, saveAutoLockPrefs } from "@/lib/autoLock";
import { startScreensaver } from "@/lib/screensaver";
import { Screensaver } from "./Screensaver";

const navigate = vi.fn();
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => navigate }));

const disguise = { id: "none" as string };
vi.mock("@/lib/disguise", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/disguise")>()),
  useDisguise: () => ({ id: disguise.id, name: "Focus", icon: "" }),
}));

const poster = {
  id: 42,
  itemType: "video",
  thumbnailFile: "42.jpg",
  title: "Golden Hour",
  performers: [{ name: "Ava" }, { name: "Mia" }],
  studio: "Vixen",
};

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ items: [poster] }) });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  navigate.mockReset();
  disguise.id = "none";
  localStorage.clear();
});

/** Starts it as Settings' Preview does, then waits out the wake grace. */
async function startAndSettle() {
  render(<Screensaver />);
  act(() => startScreensaver());
  await act(async () => {
    vi.advanceTimersByTime(2000);
  });
}

describe("screensaver", () => {
  it("starts from Preview and names the poster on screen", async () => {
    await startAndSettle();
    expect(await screen.findByText("Golden Hour")).toBeInTheDocument();
    expect(screen.getByText("Ava, Mia · Vixen")).toBeInTheDocument();
    expect(screen.getByText("Enter to watch · any key to return")).toBeInTheDocument();
  });

  it("opens the poster on Enter", async () => {
    await startAndSettle();
    await screen.findByText("Golden Hour");
    fireEvent.keyDown(window, { key: "Enter" });
    expect(navigate).toHaveBeenCalledWith({ to: "/watch/$itemId", params: { itemId: "42" }, search: {} });
    expect(screen.queryByText("Golden Hour")).not.toBeInTheDocument();
  });

  it("only closes on any other key", async () => {
    await startAndSettle();
    await screen.findByText("Golden Hour");
    fireEvent.keyDown(window, { key: "a" });
    expect(navigate).not.toHaveBeenCalled();
    expect(screen.queryByText("Golden Hour")).not.toBeInTheDocument();
  });

  it("shows only the clock under a disguise, and never opens a video", async () => {
    disguise.id = "focus";
    await startAndSettle();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.queryByText("Golden Hour")).not.toBeInTheDocument();
    expect(screen.getByRole("presentation").textContent).toMatch(/\d/);
    fireEvent.keyDown(window, { key: "Enter" });
    expect(navigate).not.toHaveBeenCalled();
    expect(screen.queryByRole("presentation")).not.toBeInTheDocument();
  });

  it("asks for a lock as it starts and when woken, when set to", async () => {
    saveAutoLockPrefs({ idleMinutes: 0, lockWhenHidden: false, lockOnScreensaver: true });
    const locking = vi.fn();
    const lockNow = vi.fn();
    window.addEventListener(SCREENSAVER_LOCKING_EVENT, locking);
    window.addEventListener(LOCK_NOW_EVENT, lockNow);
    try {
      await startAndSettle();
      expect(locking).toHaveBeenCalledTimes(1);
      await screen.findByText("Golden Hour");
      fireEvent.keyDown(window, { key: "Enter" });
      // The video first, so unlocking lands on it.
      expect(navigate).toHaveBeenCalled();
      expect(lockNow).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener(SCREENSAVER_LOCKING_EVENT, locking);
      window.removeEventListener(LOCK_NOW_EVENT, lockNow);
    }
  });

  it("asks for no lock when not set to", async () => {
    const lockNow = vi.fn();
    window.addEventListener(LOCK_NOW_EVENT, lockNow);
    try {
      await startAndSettle();
      fireEvent.keyDown(window, { key: "a" });
      expect(lockNow).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener(LOCK_NOW_EVENT, lockNow);
    }
  });
});
