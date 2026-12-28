// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EVEN_VOLUME_RAMP_SECONDS, gainFromDb, resetEvenVolumeForTest, useEvenVolume } from "./useEvenVolume";

/** A stand-in Web Audio graph that records what the hook asks of it. */
class FakeParam {
  value = 1;
  ramps: { to: number; at: number }[] = [];
  cancelScheduledValues() {}
  setValueAtTime(value: number) {
    this.value = value;
  }
  linearRampToValueAtTime(to: number, at: number) {
    this.ramps.push({ to, at });
    this.value = to;
  }
}

const contexts: FakeContext[] = [];
class FakeContext {
  state: AudioContextState = "running";
  currentTime = 10;
  destination = {};
  sources: HTMLMediaElement[] = [];
  gainNodes: { gain: FakeParam; context: FakeContext; connect: () => unknown; disconnect: () => void }[] = [];
  constructor() {
    contexts.push(this);
  }
  resume = vi.fn(async () => {
    this.state = "running";
  });
  createMediaElementSource(media: HTMLMediaElement) {
    this.sources.push(media);
    return { connect: (node: unknown) => node };
  }
  createGain() {
    const node = { gain: new FakeParam(), context: this, connect: () => ({}), disconnect: vi.fn() };
    this.gainNodes.push(node);
    return node;
  }
}

function videoRefFor() {
  const video = document.createElement("video");
  document.body.append(video);
  return { video, ref: { current: video } as React.RefObject<HTMLVideoElement | null> };
}

beforeEach(() => {
  contexts.length = 0;
  resetEvenVolumeForTest();
  vi.stubGlobal("AudioContext", FakeContext);
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

describe("useEvenVolume", () => {
  it("turns the gain to the video's level while playing and enabled", () => {
    const { video, ref } = videoRefFor();
    renderHook(() => useEvenVolume(ref, -6, true));
    expect(contexts).toHaveLength(1);
    expect(contexts[0].sources).toEqual([video]);
    const [node] = contexts[0].gainNodes;
    expect(node.gain.value).toBeCloseTo(gainFromDb(-6), 5);
    // Ramped rather than set, so it doesn't click.
    expect(node.gain.ramps.at(-1)!.at).toBeCloseTo(10 + EVEN_VOLUME_RAMP_SECONDS, 5);
  });

  it("leaves the sound alone when disabled or unread", () => {
    const { ref } = videoRefFor();
    renderHook(() => useEvenVolume(ref, -6, false));
    renderHook(() => useEvenVolume(ref, null, true));
    expect(contexts).toHaveLength(0);
  });

  it("goes back to the file's own level when turned off", () => {
    const { ref } = videoRefFor();
    const { rerender } = renderHook(({ enabled }) => useEvenVolume(ref, 8, enabled), {
      initialProps: { enabled: true },
    });
    const [node] = contexts[0].gainNodes;
    expect(node.gain.value).toBeCloseTo(gainFromDb(8), 5);
    rerender({ enabled: false });
    expect(node.gain.value).toBe(1);
    // Routed once; turning it back on reuses the same node.
    rerender({ enabled: true });
    expect(contexts[0].gainNodes).toHaveLength(1);
    expect(node.gain.value).toBeCloseTo(gainFromDb(8), 5);
  });

  it("follows the player's <video> when it is remounted", () => {
    const first = videoRefFor();
    const ref = { current: first.video } as React.MutableRefObject<HTMLVideoElement | null>;
    const { rerender } = renderHook(({ gain }) => useEvenVolume(ref, gain, true), {
      initialProps: { gain: -3 },
    });
    first.video.remove();
    const second = document.createElement("video");
    document.body.append(second);
    ref.current = second;
    rerender({ gain: 4 });
    expect(contexts).toHaveLength(1);
    expect(contexts[0].sources).toEqual([first.video, second]);
    expect(contexts[0].gainNodes[0].disconnect).toHaveBeenCalled();
    expect(contexts[0].gainNodes[1].gain.value).toBeCloseTo(gainFromDb(4), 5);
  });

  it("waits for a play to start a suspended context rather than routing into silence", async () => {
    class Suspended extends FakeContext {
      state: AudioContextState = "suspended";
      resume = vi.fn(async () => {
        throw new Error("needs a gesture");
      });
    }
    vi.stubGlobal("AudioContext", Suspended);
    const { video, ref } = videoRefFor();
    renderHook(() => useEvenVolume(ref, -6, true));
    await act(async () => {});
    expect(contexts[0].sources).toHaveLength(0);

    contexts[0].resume = vi.fn(async () => {
      contexts[0].state = "running";
    });
    await act(async () => {
      video.dispatchEvent(new Event("play"));
    });
    expect(contexts[0].sources).toEqual([video]);
    expect(contexts[0].gainNodes[0].gain.value).toBeCloseTo(gainFromDb(-6), 5);
  });
});
