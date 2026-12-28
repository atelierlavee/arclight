// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { saveAutoLockPrefs, useLockTriggers } from "./autoLock";

/** Stands in for the Mac app's preload, which delivers shell:sleep. */
let sleep: (() => void) | null = null;

beforeEach(() => {
  window.arcDesktop = {
    touchId: async () => null,
    onSleep: (callback) => {
      sleep = callback;
      return () => {
        if (sleep === callback) sleep = null;
      };
    },
  };
  // jsdom has no media playback; what matters is that pause is called.
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  document.body.innerHTML = "<video></video><audio></audio>";
});

afterEach(() => {
  delete window.arcDesktop;
  sleep = null;
  document.body.innerHTML = "";
  window.localStorage.clear();
  vi.restoreAllMocks();
});

function setup(active: boolean) {
  const onIdle = vi.fn();
  const onPanic = vi.fn();
  const hook = renderHook(() => useLockTriggers({ active, onIdle, onPanic }));
  return { onIdle, onPanic, hook };
}

describe("the Mac going to sleep", () => {
  it("pauses everything but does not lock when Lock when I switch away is off", () => {
    saveAutoLockPrefs({ idleMinutes: 0, lockWhenHidden: false, lockOnScreensaver: false });
    const { onIdle } = setup(true);
    sleep?.();
    expect(HTMLMediaElement.prototype.pause).toHaveBeenCalledTimes(2);
    expect(onIdle).not.toHaveBeenCalled();
  });

  it("pauses everything and locks when Lock when I switch away is on", () => {
    saveAutoLockPrefs({ idleMinutes: 0, lockWhenHidden: true, lockOnScreensaver: false });
    const { onIdle, onPanic } = setup(true);
    sleep?.();
    expect(HTMLMediaElement.prototype.pause).toHaveBeenCalledTimes(2);
    expect(onIdle).toHaveBeenCalledTimes(1);
    expect(onPanic).not.toHaveBeenCalled();
  });

  it("still pauses when already locked, without locking again", () => {
    saveAutoLockPrefs({ idleMinutes: 0, lockWhenHidden: true, lockOnScreensaver: false });
    const { onIdle } = setup(false);
    sleep?.();
    expect(HTMLMediaElement.prototype.pause).toHaveBeenCalledTimes(2);
    expect(onIdle).not.toHaveBeenCalled();
  });

  it("stops listening when unmounted", () => {
    const { hook } = setup(true);
    hook.unmount();
    expect(sleep).toBeNull();
  });
});
