// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { act, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { leftMs, readSession, startSession } from "@/lib/sessionTimer";
import { ToastProvider } from "@/lib/toast";
import { SessionTimer, SessionTimerButton } from "./SessionTimer";

vi.mock("@/lib/progressApi", () => ({ useProgress: () => ({ data: { hidden: false } }), isProgress: () => true }));
vi.mock("@/lib/appearance", () => ({ useAppearance: () => ({ discreet: false }) }));

const fetched = vi.fn(async (..._: unknown[]) => new Response(JSON.stringify({ points: 50 })));

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
  vi.stubGlobal("fetch", fetched);
  fetched.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function show() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider>
        <SessionTimerButton />
        <SessionTimer />
      </ToastProvider>
    </QueryClientProvider>,
  );
}

/** Time spent in the app, with the mouse moving. */
async function use(seconds: number) {
  for (let i = 0; i < seconds; i += 10) {
    fireEvent.pointerMove(window);
    await act(async () => vi.advanceTimersByTimeAsync(Math.min(10, seconds - i) * 1000));
  }
}

describe("SessionTimer", () => {
  it("asks how long, then counts down", async () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "15 minutes" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await use(60);
    expect(screen.getByRole("button", { name: "Session timer: 14 min left" })).toBeInTheDocument();
  });

  it("takes Escape as no limit, and keeps keys from the player", () => {
    show();
    const player = vi.fn();
    window.addEventListener("keydown", player);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: " " });
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    window.removeEventListener("keydown", player);
    expect(player).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(leftMs(readSession())).toBeNull();
  });

  it("says two minutes before, once, then pauses at the end and pays for stopping", async () => {
    show();
    act(() => startSession(3));
    await use(61);
    expect(screen.getByText("2 minutes left")).toBeInTheDocument();
    await use(20);
    expect(screen.queryByText("2 minutes left")).toBeNull();

    const video = document.createElement("video");
    video.pause = vi.fn();
    document.body.append(video);
    await use(110);
    expect(screen.getByRole("dialog", { name: "Time's up" })).toBeInTheDocument();
    expect(video.pause).toHaveBeenCalledTimes(1);
    fireEvent.play(video);
    expect(video.pause).toHaveBeenCalledTimes(2);
    video.remove();

    await act(async () => fireEvent.click(screen.getByRole("button", { name: "I’m done" })));
    expect(fetched).toHaveBeenCalledWith("/api/progress/stopped-on-time", { method: "POST" });
    expect(screen.getByText("+50 Sin")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("gives five more minutes, and then no points", async () => {
    show();
    act(() => startSession(1));
    await use(61);
    fireEvent.click(screen.getByRole("button", { name: "5 more minutes" }));
    await use(301);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "I’m done" })));
    expect(fetched).not.toHaveBeenCalled();
  });

  it("sets any length from the top bar and shows the day so far", async () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "No limit" }));
    await use(120);
    fireEvent.click(screen.getByRole("button", { name: "Session timer" }));
    expect(screen.getByText("2 min")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Other number of minutes"), { target: { value: "25" } });
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    expect(leftMs(readSession())).toBe(25 * 60_000);
  });
});
