// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Cut } from "@/lib/cuts";
import { useCuts } from "./useCuts";

const cuts: Cut[] = [
  { id: 1, startSeconds: 0, endSeconds: 10 },
  { id: 2, startSeconds: 100, endSeconds: 200 },
  { id: 3, startSeconds: 500, endSeconds: 600 },
];

let frames: FrameRequestCallback[] = [];
beforeEach(() => {
  frames = [];
  vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) => frames.push(run));
  vi.stubGlobal("cancelAnimationFrame", () => {});
});
afterEach(() => vi.unstubAllGlobals());

/** A playing video whose clock the test moves; `seeks` are the jumps made. */
function mount(props: Partial<Parameters<typeof useCuts>[0]> = {}) {
  let time = 50;
  const seeks: number[] = [];
  const video = Object.assign(document.createElement("video"), { play: vi.fn(async () => {}) });
  Object.defineProperties(video, {
    paused: { value: false, writable: true },
    duration: { value: 600.4 },
    readyState: { value: 4, writable: true },
    currentTime: { configurable: true, get: () => time, set: (next: number) => { seeks.push(next); time = next; } },
  });
  const videoRef = { current: video };
  const hook = renderHook((extra: object) => useCuts({ videoRef, videoId: 1, cuts, active: true, duration: 600, ...props, ...extra }), {
    initialProps: {},
  });
  const playTo = (seconds: number) => {
    time = seconds;
    act(() => frames.splice(0).forEach((run) => run(0)));
  };
  return { ...hook, seeks, playTo, video };
}

it("jumps over a cut once, says so, and leaves the rest alone", () => {
  const { result, seeks, playTo } = mount();
  playTo(99);
  expect(seeks).toEqual([]);
  playTo(100.02);
  expect(seeks).toEqual([200]);
  expect(result.current.skipped?.id).toBe(2);
  playTo(200.1);
  expect(seeks).toEqual([200]);
});

it("jumps a frame early, so the cut's first one never shows", () => {
  const { seeks, playTo } = mount();
  playTo(99.9);
  expect(seeks).toEqual([]);
  playTo(99.97);
  expect(seeks).toEqual([200]);
});

it("Undo plays that part this once", () => {
  const { result, seeks, playTo } = mount();
  playTo(100.02);
  act(() => result.current.undo());
  expect(seeks).toEqual([200, 100]);
  expect(result.current.skipped).toBeNull();
  playTo(150);
  playTo(201);
  expect(seeks).toHaveLength(2);
  playTo(101);
  expect(seeks.at(-1)).toBe(200);
});

it("plays a cut that was clicked on", () => {
  const { result, seeks, playTo } = mount();
  act(() => result.current.allowAt(150));
  playTo(150);
  expect(seeks).toEqual([]);
});

it("goes to the real end for a cut that reaches it, so the video finishes", () => {
  const { seeks, playTo } = mount();
  playTo(500.1);
  expect(seeks).toEqual([600.4]);
});

it("starts past a cut at the start, and skips back over one", () => {
  const { result } = mount();
  expect(result.current.startAt(0)).toBe(10);
  expect(result.current.skipFrom(203, -10)).toBe(93);
});

it("does nothing on Full, until another video", () => {
  const { result, rerender, seeks, playTo } = mount();
  act(() => result.current.setFull(true));
  playTo(150);
  expect(seeks).toEqual([]);
  expect(result.current.startAt(0)).toBe(0);
  rerender({ videoId: 2 });
  expect(result.current.full).toBe(false);
  playTo(150);
  expect(seeks).toEqual([200]);
});

it("does nothing while casting, or while paused", () => {
  const casting = mount({ active: false });
  casting.playTo(150);
  expect(casting.seeks).toEqual([]);
  const paused = mount();
  (paused.video as { paused: boolean }).paused = true;
  paused.playTo(150);
  expect(paused.seeks).toEqual([]);
});

it("waits until the video knows where it starts", () => {
  const { result, seeks, playTo, video } = mount();
  (video as { readyState: number }).readyState = 0;
  act(() => result.current.allowAt(150));
  // The new element's clock reads 0 for a moment, inside the first cut.
  playTo(0);
  expect(seeks).toEqual([]);
  (video as { readyState: number }).readyState = 4;
  playTo(150);
  expect(seeks).toEqual([]);
});

it("keeps working in a hidden window, from the video's own clock", () => {
  const { seeks, video } = mount();
  Object.defineProperty(video, "currentTime", { get: () => 120, set: (next: number) => seeks.push(next) });
  act(() => void video.dispatchEvent(new Event("timeupdate")));
  expect(seeks).toEqual([200]);
});
