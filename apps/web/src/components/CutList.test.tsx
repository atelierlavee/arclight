// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const toast = vi.hoisted(() => vi.fn());
vi.mock("@/lib/toast", () => ({ useToast: () => ({ toast }) }));

import type { Marker } from "@/lib/markerApi";
import { CutList } from "./CutList";
import { useCutMarking } from "./mediaDetail/CutControls";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function server(ok = true) {
  const calls: { url: string; method?: string; body?: unknown }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return ok ? Response.json({ cuts: [] }) : Response.json({ error: "Too short" }, { status: 400 });
  }));
  return calls;
}
const wrapper = ({ children }: { children: React.ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
);
const cuts = [{ id: 4, startSeconds: 250, endSeconds: 300.5 }];

it("changes an edge, plays a cut and puts one back", async () => {
  const calls = server();
  const onJump = vi.fn();
  render(<CutList itemId={7} cuts={cuts} onJump={onJump} />, { wrapper });
  const end = screen.getByLabelText("Ends at");
  expect(end).toHaveValue("5:00.5");
  fireEvent.change(end, { target: { value: "5:10" } });
  fireEvent.blur(end);
  await waitFor(() => expect(calls).toEqual([{ url: "/api/cuts/4", method: "PUT", body: { startSeconds: 250, endSeconds: 310 } }]));
  fireEvent.click(screen.getByRole("button", { name: "Play the cut at 4:10" }));
  expect(onJump).toHaveBeenCalledWith(250);
  fireEvent.click(screen.getByRole("button", { name: "Put back the part at 4:10" }));
  await waitFor(() => expect(calls.at(-1)).toMatchObject({ url: "/api/cuts/4", method: "DELETE" }));
});

it("goes back to the old time when what was typed isn't one, or was refused", async () => {
  const calls = server(false);
  render(<CutList itemId={7} cuts={cuts} onJump={vi.fn()} />, { wrapper });
  const start = screen.getByLabelText("Starts at");
  fireEvent.change(start, { target: { value: "soon" } });
  fireEvent.blur(start);
  expect(start).toHaveValue("4:10");
  expect(calls).toEqual([]);
  fireEvent.change(start, { target: { value: "5:00" } });
  fireEvent.blur(start);
  expect(await screen.findByText("Too short")).toBeInTheDocument();
  expect(start).toHaveValue("4:10");
});

it("marks a part with two presses, in either order, or cuts the chapter on screen", async () => {
  const calls = server();
  const video = { currentTime: 80 } as HTMLVideoElement;
  const markers = [
    { id: 1, title: "Intro", startSeconds: 0, endSeconds: 60 },
    { id: 2, title: "Talk", startSeconds: 60, endSeconds: null },
  ] as unknown as Marker[];
  const videoRef = { current: video };
  const { result } = renderHook(() => useCutMarking({ videoRef, videoId: 7, markers, duration: 100 }), { wrapper });
  act(() => result.current.press());
  expect(result.current.start).toBe(80);
  video.currentTime = 70;
  act(() => result.current.press());
  await waitFor(() => expect(calls.at(-1)?.body).toEqual({ startSeconds: 70, endSeconds: 80 }));
  expect(result.current.start).toBeNull();
  act(() => result.current.chapterAt(75)!.cut());
  await waitFor(() => expect(calls.at(-1)?.body).toEqual({ startSeconds: 60, endSeconds: 100 }));
});
