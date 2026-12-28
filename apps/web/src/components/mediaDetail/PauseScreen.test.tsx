// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { createRef } from "react";
import { act, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { minutesLeftLabel, PauseScreen } from "./PauseScreen";
import { pauseScreenAllowed } from "./playerOverlays";
import { PAUSE_SCREEN_DELAY_MS, usePauseScreen } from "./usePauseScreen";

function pausedVideo(): React.RefObject<HTMLVideoElement | null> {
  const ref = createRef<HTMLVideoElement | null>() as React.MutableRefObject<HTMLVideoElement | null>;
  const video = document.createElement("video");
  // jsdom's media elements start paused and never end, which is a pause.
  ref.current = video;
  return ref;
}

describe("usePauseScreen", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("shows after three seconds paused, and not before", () => {
    const videoRef = pausedVideo();
    const { result } = renderHook(() => usePauseScreen({ videoRef, active: true, playing: false }));
    act(() => vi.advanceTimersByTime(PAUSE_SCREEN_DELAY_MS - 100));
    expect(result.current).toBe(false);
    act(() => vi.advanceTimersByTime(200));
    expect(result.current).toBe(true);
  });

  it("hides at once on play", () => {
    const videoRef = pausedVideo();
    const { result, rerender } = renderHook(
      ({ playing }) => usePauseScreen({ videoRef, active: true, playing }),
      { initialProps: { playing: false } },
    );
    act(() => vi.advanceTimersByTime(PAUSE_SCREEN_DELAY_MS));
    expect(result.current).toBe(true);
    rerender({ playing: true });
    expect(result.current).toBe(false);
  });

  it("hides on mouse movement and comes back once left alone", () => {
    const videoRef = pausedVideo();
    const { result } = renderHook(() => usePauseScreen({ videoRef, active: true, playing: false }));
    act(() => vi.advanceTimersByTime(PAUSE_SCREEN_DELAY_MS));
    expect(result.current).toBe(true);
    act(() => {
      window.dispatchEvent(new MouseEvent("mousemove"));
    });
    expect(result.current).toBe(false);
    act(() => vi.advanceTimersByTime(PAUSE_SCREEN_DELAY_MS));
    expect(result.current).toBe(true);
  });

  it("hides on a key", () => {
    const videoRef = pausedVideo();
    const { result } = renderHook(() => usePauseScreen({ videoRef, active: true, playing: false }));
    act(() => vi.advanceTimersByTime(PAUSE_SCREEN_DELAY_MS));
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft" }));
    });
    expect(result.current).toBe(false);
  });

  it("never shows when it isn't allowed", () => {
    const videoRef = pausedVideo();
    const { result } = renderHook(() => usePauseScreen({ videoRef, active: false, playing: false }));
    act(() => vi.advanceTimersByTime(PAUSE_SCREEN_DELAY_MS * 3));
    expect(result.current).toBe(false);
  });

  it("leaves the end of a video to the end card", () => {
    const videoRef = pausedVideo();
    Object.defineProperty(videoRef.current, "ended", { value: true });
    const { result } = renderHook(() => usePauseScreen({ videoRef, active: true, playing: false }));
    act(() => vi.advanceTimersByTime(PAUSE_SCREEN_DELAY_MS * 2));
    expect(result.current).toBe(false);
  });
});

describe("when the pause screen is allowed", () => {
  const base = { setting: true, playing: true, isVideo: true, mini: false, discreet: false, casting: false };

  it("is allowed in the full player during playback", () => {
    expect(pauseScreenAllowed(base)).toBe(true);
  });

  it("is never allowed in the mini player, discreet mode, casting, the preview, or with the setting off", () => {
    expect(pauseScreenAllowed({ ...base, mini: true })).toBe(false);
    expect(pauseScreenAllowed({ ...base, discreet: true })).toBe(false);
    expect(pauseScreenAllowed({ ...base, casting: true })).toBe(false);
    expect(pauseScreenAllowed({ ...base, playing: false })).toBe(false);
    expect(pauseScreenAllowed({ ...base, setting: false })).toBe(false);
  });
});

describe("minutes left", () => {
  it("counts whole minutes, rounding up", () => {
    expect(minutesLeftLabel(1800, 360)).toBe("24 min left");
    expect(minutesLeftLabel(1800, 361)).toBe("24 min left");
    expect(minutesLeftLabel(1800, 420)).toBe("23 min left");
  });

  it("never says less than a minute or below zero", () => {
    expect(minutesLeftLabel(1800, 1790)).toBe("1 min left");
    expect(minutesLeftLabel(1800, 1900)).toBe("1 min left");
  });

  it("says nothing without a duration", () => {
    expect(minutesLeftLabel(null, 10)).toBeNull();
    expect(minutesLeftLabel(0, 0)).toBeNull();
  });
});

describe("PauseScreen", () => {
  it("shows the title, details, muses, chapter and description", () => {
    render(
      <PauseScreen
        visible
        title="Late Checkout"
        studio="Blue Hour"
        releaseDate="2024-03-12"
        durationSeconds={1800}
        performers={[
          { id: 1, name: "Ava" },
          { id: 2, name: "Mia" },
        ]}
        description="A quiet hotel afternoon."
        currentTime={360}
        chapter="Kissing"
      />,
    );
    expect(screen.getByText("You're watching")).toBeInTheDocument();
    expect(screen.getByText("Late Checkout")).toBeInTheDocument();
    expect(screen.getByText(/Blue Hour · .*2024 · 30m/)).toBeInTheDocument();
    expect(screen.getByText("24 min left")).toBeInTheDocument();
    expect(screen.getByText("Ava, Mia")).toBeInTheDocument();
    expect(screen.getByText("Now: Kissing")).toBeInTheDocument();
    expect(screen.getByText("A quiet hotel afternoon.")).toBeInTheDocument();
    expect(screen.getByTestId("pause-screen")).toHaveClass("opacity-100");
  });

  it("is see-through and hidden from assistive tech when not shown", () => {
    render(
      <PauseScreen
        visible={false}
        title="Late Checkout"
        studio={null}
        releaseDate={null}
        durationSeconds={null}
        performers={[]}
        description={null}
        currentTime={0}
        chapter={null}
      />,
    );
    const overlay = screen.getByTestId("pause-screen");
    expect(overlay).toHaveClass("opacity-0");
    expect(overlay).toHaveAttribute("aria-hidden", "true");
  });
});
