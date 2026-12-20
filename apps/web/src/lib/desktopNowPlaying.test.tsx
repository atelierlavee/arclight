// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useRef } from "react";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CompanionCommand, DesktopBridge } from "./desktopBridge";
import { useDesktopNowPlaying } from "./desktopNowPlaying";

afterEach(() => {
  cleanup();
  delete window.arcDesktop;
});

function setup(playing: boolean) {
  let command: (command: CompanionCommand) => void = () => {};
  const bridge: DesktopBridge = {
    touchId: vi.fn(async () => null),
    reportState: vi.fn(),
    reportNowPlaying: vi.fn(),
    onCommand: (callback) => {
      command = callback;
      return () => {
        command = () => {};
      };
    },
  };
  window.arcDesktop = bridge;
  const controls = { togglePlay: vi.fn(), skip: vi.fn(), fire: vi.fn(), next: vi.fn() };

  function Player({ on }: { on: boolean }) {
    const videoRef = useRef<HTMLVideoElement>(null);
    useDesktopNowPlaying({
      item: { id: 7, title: "On Screen", thumbnailFile: null, durationSeconds: 600 },
      playing: on,
      videoRef,
      hasNext: true,
      ...controls,
    });
    return <video ref={videoRef} />;
  }
  const view = render(<Player on={playing} />);
  return { bridge, controls, command: (c: CompanionCommand) => act(() => command(c)), view, Player };
}

describe("useDesktopNowPlaying", () => {
  it("reports what plays, obeys the panel, and clears when it stops", () => {
    const { bridge, controls, command, view, Player } = setup(true);
    expect(bridge.reportNowPlaying).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 7, title: "On Screen", duration: 600, hasNext: true }),
    );

    command({ type: "toggle-play" });
    command({ type: "skip-back" });
    command({ type: "fire" });
    command({ type: "next" });
    expect(controls.togglePlay).toHaveBeenCalled();
    expect(controls.skip).toHaveBeenCalledWith(-10);
    expect(controls.fire).toHaveBeenCalled();
    expect(controls.next).toHaveBeenCalled();

    const video = view.container.querySelector("video")!;
    command({ type: "volume", value: 0.3 });
    expect(video.volume).toBeCloseTo(0.3);
    command({ type: "mute" });
    expect(video.muted).toBe(true);

    view.rerender(<Player on={false} />);
    expect(bridge.reportNowPlaying).toHaveBeenLastCalledWith(null);
  });

  it("says nothing while only the preview runs", () => {
    const { bridge } = setup(false);
    expect(bridge.reportNowPlaying).not.toHaveBeenCalled();
  });
});
