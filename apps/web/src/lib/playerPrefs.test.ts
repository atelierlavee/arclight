// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PICTURE_DEFAULT,
  PLAYBACK_RATES,
  pictureFilter,
  readPicture,
  readPlaybackSwitch,
  readRate,
  readVolume,
  writePicture,
  writePlaybackSwitch,
  writeRate,
  writeVolume,
} from "./playerPrefs.js";

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("volume", () => {
  it("defaults to full volume when nothing is stored", () => {
    expect(readVolume()).toBe(1);
  });

  it("round-trips a value", () => {
    writeVolume(0.42);
    expect(readVolume()).toBeCloseTo(0.42, 5);
  });

  it("treats a stored 0 as a real choice, not a missing value", () => {
    // Silence is a deliberate setting; falling back to 1 would un-mute you.
    writeVolume(0);
    expect(readVolume()).toBe(0);
  });

  it("clamps out-of-range values on the way in", () => {
    writeVolume(5);
    expect(readVolume()).toBe(1);
    writeVolume(-5);
    expect(readVolume()).toBe(0);
  });

  it("falls back when the stored value is not a number", () => {
    localStorage.setItem("player-volume", "loud");
    expect(readVolume()).toBe(1);
  });
});

describe("playback rate", () => {
  it("defaults to normal speed", () => {
    expect(readRate()).toBe(1);
  });

  it("round-trips an offered rate", () => {
    writeRate(1.5);
    expect(readRate()).toBe(1.5);
  });

  it("rejects a rate outside the offered set", () => {
    // A hand-edited value must not leave playback stuck somewhere the menu
    // can't get you back from.
    localStorage.setItem("player-rate", "17");
    expect(readRate()).toBe(1);
  });

  it("offers normal speed among its rates", () => {
    expect(PLAYBACK_RATES).toContain(1);
  });
});

describe("when localStorage is unavailable", () => {
  it("reads fall back instead of throwing", () => {
    // Some privacy configurations throw on access rather than returning null;
    // an unguarded read here would take down the whole modal.
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });
    expect(readVolume()).toBe(1);
    expect(readRate()).toBe(1);
  });

  it("writes fail silently instead of throwing", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    expect(() => writeVolume(0.5)).not.toThrow();
    expect(() => writeRate(2)).not.toThrow();
  });
});

describe("picture", () => {
  it("defaults to the file as it is", () => {
    expect(readPicture(7)).toEqual(PICTURE_DEFAULT);
    expect(pictureFilter(readPicture(7))).toBeUndefined();
  });

  it("round-trips per video", () => {
    writePicture(7, { brightness: 120, contrast: 110, saturation: 90 });
    expect(readPicture(7)).toEqual({ brightness: 120, contrast: 110, saturation: 90 });
    expect(readPicture(8)).toEqual(PICTURE_DEFAULT);
  });

  it("stores nothing at the default, which also clears an earlier value", () => {
    writePicture(7, { brightness: 120, contrast: 100, saturation: 100 });
    writePicture(7, PICTURE_DEFAULT);
    expect(localStorage.getItem("player-picture-7")).toBeNull();
  });

  it("clamps stored values and survives bad JSON", () => {
    localStorage.setItem("player-picture-7", JSON.stringify({ brightness: 999, contrast: 1, saturation: "x" }));
    expect(readPicture(7)).toEqual({ brightness: 150, contrast: 50, saturation: 100 });
    localStorage.setItem("player-picture-7", JSON.stringify({ brightness: 100, contrast: 100, saturation: -20 }));
    expect(readPicture(7)).toEqual({ brightness: 100, contrast: 100, saturation: 0 });
    localStorage.setItem("player-picture-7", "{nope");
    expect(readPicture(7)).toEqual(PICTURE_DEFAULT);
  });

  it("lets colour go all the way to black and white", () => {
    writePicture(7, { brightness: 100, contrast: 100, saturation: 0 });
    expect(pictureFilter(readPicture(7))).toBe("brightness(100%) contrast(100%) saturate(0%)");
  });

  it("builds the CSS filter", () => {
    expect(pictureFilter({ brightness: 120, contrast: 110, saturation: 90 })).toBe(
      "brightness(120%) contrast(110%) saturate(90%)",
    );
  });
});

describe("playback switches", () => {
  it("are on until turned off", () => {
    expect(readPlaybackSwitch("evenVolume")).toBe(true);
    expect(readPlaybackSwitch("pauseDetails")).toBe(true);
    expect(readPlaybackSwitch("headphonesGuard")).toBe(true);
  });

  it("round-trip each on its own", () => {
    writePlaybackSwitch("pauseDetails", false);
    expect(readPlaybackSwitch("pauseDetails")).toBe(false);
    expect(readPlaybackSwitch("evenVolume")).toBe(true);
    writePlaybackSwitch("pauseDetails", true);
    expect(readPlaybackSwitch("pauseDetails")).toBe(true);
  });

  it("stay on when storage throws", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(readPlaybackSwitch("headphonesGuard")).toBe(true);
    // And one that waits to be turned on stays off.
    expect(readPlaybackSwitch("startAtAction")).toBe(false);
  });

  it("leave Start at the action off until it's turned on", () => {
    expect(readPlaybackSwitch("startAtAction")).toBe(false);
    writePlaybackSwitch("startAtAction", true);
    expect(readPlaybackSwitch("startAtAction")).toBe(true);
    writePlaybackSwitch("startAtAction", false);
    expect(readPlaybackSwitch("startAtAction")).toBe(false);
  });
});
