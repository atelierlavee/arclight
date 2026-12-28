// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useLogoCrop } from "./useLogoCrop";

/** A playing <video> in a 1600×900 frame, its own size not known yet. */
function player() {
  const frame = document.createElement("div");
  Object.defineProperty(frame, "clientWidth", { value: 1600 });
  Object.defineProperty(frame, "clientHeight", { value: 900 });
  const video = document.createElement("video");
  frame.appendChild(video);
  const size = { width: 0, height: 0 };
  Object.defineProperty(video, "videoWidth", { get: () => size.width });
  Object.defineProperty(video, "videoHeight", { get: () => size.height });
  return { videoRef: { current: video }, video, size };
}

describe("useLogoCrop", () => {
  it("places the video once its size is known, so subtitles sit above the cut strip", () => {
    const { videoRef, video, size } = player();
    const { result } = renderHook(() =>
      useLogoCrop({ videoRef, crop: { edge: "bottom", fraction: 0.1 }, active: true, mode: "playing", videoId: 1 }),
    );
    expect(result.current).toBeUndefined();

    act(() => {
      size.width = 1920;
      size.height = 1080;
      video.dispatchEvent(new Event("loadedmetadata"));
    });
    // The element (and the subtitles the browser draws inside it) ends
    // where the kept picture ends.
    expect(result.current?.height).toBeCloseTo(810);
    expect(Number(result.current?.top) + Number(result.current?.height)).toBeCloseTo(855);
  });

  it("crops nothing while casting or with Hide logo off", () => {
    const { videoRef, size } = player();
    size.width = 1920;
    size.height = 1080;
    const casting = renderHook(() =>
      useLogoCrop({ videoRef, crop: { edge: "bottom", fraction: 0.1 }, active: false, mode: "playing", videoId: 1 }),
    );
    expect(casting.result.current).toBeUndefined();
    const off = renderHook(() => useLogoCrop({ videoRef, crop: null, active: true, mode: "playing", videoId: 1 }));
    expect(off.result.current).toBeUndefined();
  });
});
