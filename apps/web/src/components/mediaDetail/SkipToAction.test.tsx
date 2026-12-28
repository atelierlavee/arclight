// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { act, render, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { MediaItemDetail } from "@/lib/mediaItemApi";
import { SeekStrip } from "../SeekStrip";
import { SKIP_INTRO_SECONDS, skipToActionShown } from "./SkipToAction";
import { useVideoPlayback } from "./useVideoPlayback";

describe("when Skip to the action shows", () => {
  const at = (currentTime: number, controls: boolean, startedAt = 0) =>
    skipToActionShown({ start: 300, currentTime, controls, startedAt });

  it("shows with the controls before the point, and never past it", () => {
    expect(at(100, true)).toBe("with-controls");
    expect(at(100, false)).toBe("hidden");
    expect(at(300, true)).toBe("hidden");
    expect(at(450, true)).toBe("hidden");
  });

  it("stays up without the controls for the first seconds of a play from the start", () => {
    expect(at(0, false)).toBe("always");
    expect(at(SKIP_INTRO_SECONDS - 1, false)).toBe("always");
    expect(at(SKIP_INTRO_SECONDS + 1, false)).toBe("hidden");
    // A play that resumed partway in doesn't get it.
    expect(at(5, false, 3)).toBe("hidden");
  });
});

describe("the jumps row", () => {
  const heat = () => new Array<number>(50).fill(0).map((_, i) => (i === 30 ? 5 : 0));

  function strip(currentTime: number, onSkip = () => {}) {
    return render(
      <SeekStrip
        duration={1000}
        currentTime={currentTime}
        sprite={undefined}
        visible
        heatmap={heat()}
        onSeek={() => {}}
        onJumpToBest={() => {}}
        action={{ start: 402, startedAt: 0, onSkip }}
      />,
    );
  }

  it("puts the pill beside Best part, before it, and jumps when pressed", async () => {
    const onSkip = vi.fn();
    strip(100, onSkip);
    const buttons = screen.getAllByRole("button");
    expect(buttons.map((b) => b.textContent)).toEqual(["Skip to the action · 6:42", "Best part"]);
    await userEvent.click(screen.getByRole("button", { name: /skip to the action/i }));
    expect(onSkip).toHaveBeenCalledTimes(1);
  });

  it("is gone once past the point, leaving Best part alone", () => {
    strip(410);
    expect(screen.queryByRole("button", { name: /skip to the action/i })).toBeNull();
    expect(screen.getByRole("button", { name: "Best part" })).toBeInTheDocument();
  });

  it("marks the point on the bar either way", () => {
    strip(900);
    expect(screen.getByTestId("action-tick")).toHaveStyle({ left: "40.2%" });
  });
});

describe("Start at the action", () => {
  const item = (lastPositionSeconds = 0) =>
    ({ id: 1, itemType: "video", durationSeconds: 1000, lastPositionSeconds }) as unknown as MediaItemDetail;

  function player(props: Partial<Parameters<typeof useVideoPlayback>[0]> = {}) {
    const video = { currentTime: 0, readyState: 1, muted: true, play: () => Promise.resolve() } as unknown as HTMLVideoElement;
    const initial = {
      videoRef: { current: video },
      item: item(),
      mode: "preview" as const,
      setMode: () => {},
      revealPlayerControls: () => {},
      autoPlay: true,
      resume: false,
      itemId: 1,
      startAtAction: true,
      actionStart: 300 as number | null,
      actionKnown: true,
      ...props,
    };
    const hook = renderHook((p: typeof initial) => useVideoPlayback(p), { initialProps: initial });
    return { ...hook, video, initial };
  }

  it("starts a play from the top at the action", () => {
    const { result } = player();
    expect(result.current.startPosition.current).toBe(300);
  });

  it("leaves resume and a requested moment alone", () => {
    expect(player({ resume: true, item: item(500) }).result.current.startPosition.current).toBe(500);
    expect(player({ startAt: 120 }).result.current.startPosition.current).toBe(120);
    expect(player({ startAt: 0 }).result.current.startPosition.current).toBe(0);
  });

  it("does nothing while switched off, or with no point", () => {
    expect(player({ startAtAction: false }).result.current.startPosition.current).toBe(0);
    expect(player({ actionStart: null }).result.current.startPosition.current).toBe(0);
  });

  it("moves to the action when it arrives just after the play began", () => {
    const { result, rerender, video, initial } = player({ actionStart: null, actionKnown: false });
    expect(result.current.startPosition.current).toBe(0);
    rerender({ ...initial, actionStart: 300, actionKnown: true });
    expect(result.current.startPosition.current).toBe(300);
    expect(video.currentTime).toBe(300);
  });

  it("goes to the action from Play, but not from a chapter", () => {
    const { result } = player({ autoPlay: false });
    act(() => result.current.playFromStart(0));
    expect(result.current.startPosition.current).toBe(300);
    act(() => result.current.playFromStart(42));
    expect(result.current.startPosition.current).toBe(42);
    act(() => result.current.startPlaying(0));
    expect(result.current.startPosition.current).toBe(0);
  });
});
