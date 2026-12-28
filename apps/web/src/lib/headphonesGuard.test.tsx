// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { outputSnapshot, shouldSilence, useHeadphonesGuard } from "./headphonesGuard";
import { writePlaybackSwitch } from "./playerPrefs";

const toast = vi.hoisted(() => vi.fn());
vi.mock("./toast", () => ({ useToast: () => ({ toast }) }));

const output = (deviceId: string, groupId: string, label: string) =>
  ({ kind: "audiooutput", deviceId, groupId, label }) as MediaDeviceInfo;

const speakers = output("speakers", "g-speakers", "MacBook Pro Speakers");
const airpods = output("airpods", "g-airpods", "AirPods Pro");
const defaultTo = (device: MediaDeviceInfo) => output("default", device.groupId, `Default - ${device.label}`);
const unlabelled = [output("", "", ""), output("", "", "")];

let devices: MediaDeviceInfo[];
let listeners: Set<() => void>;

beforeEach(() => {
  listeners = new Set();
  devices = [defaultTo(airpods), speakers, airpods];
  vi.stubGlobal("navigator", {
    ...navigator,
    mediaDevices: {
      enumerateDevices: vi.fn(async () => devices),
      addEventListener: (_: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
    },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  document.body.innerHTML = "";
  toast.mockClear();
});

/** A <video> that jsdom believes is playing. */
function playingVideo(): HTMLVideoElement {
  const video = document.createElement("video");
  let paused = false;
  Object.defineProperty(video, "paused", { get: () => paused });
  video.pause = vi.fn(() => {
    paused = true;
  });
  document.body.append(video);
  return video;
}

async function mount() {
  const hook = renderHook(() => useHeadphonesGuard());
  // The first listing of the outputs.
  await act(async () => {});
  return hook;
}

async function outputsChange(next: MediaDeviceInfo[]) {
  devices = next;
  await act(async () => {
    listeners.forEach((listener) => listener());
  });
}

describe("headphones guard", () => {
  it("pauses, mutes and says so when the default output goes while playing", async () => {
    const video = playingVideo();
    await mount();
    await outputsChange([defaultTo(speakers), speakers]);
    expect(video.pause).toHaveBeenCalled();
    expect(video.muted).toBe(true);
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Paused: headphones disconnected" }));
  });

  it("does nothing when nothing is playing", async () => {
    const video = document.createElement("video");
    document.body.append(video);
    await mount();
    await outputsChange([defaultTo(speakers), speakers]);
    expect(video.muted).toBe(false);
    expect(toast).not.toHaveBeenCalled();
  });

  it("does nothing when headphones connect", async () => {
    devices = [defaultTo(speakers), speakers];
    const video = playingVideo();
    await mount();
    await outputsChange([defaultTo(airpods), speakers, airpods]);
    expect(video.pause).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
  });

  it("does nothing when the switch is off", async () => {
    writePlaybackSwitch("headphonesGuard", false);
    const video = playingVideo();
    await mount();
    expect(listeners.size).toBe(0);
    await outputsChange([defaultTo(speakers), speakers]);
    expect(video.pause).not.toHaveBeenCalled();
  });

  it("acts on any change while playing when the outputs have no names", async () => {
    devices = unlabelled;
    const video = playingVideo();
    await mount();
    await outputsChange([...unlabelled, output("", "", "")]);
    expect(video.pause).toHaveBeenCalled();
    expect(toast).toHaveBeenCalledOnce();
  });

  it("ignores a muted preview clip", async () => {
    const video = playingVideo();
    video.muted = true;
    await mount();
    await outputsChange([defaultTo(speakers), speakers]);
    expect(toast).not.toHaveBeenCalled();
  });
});

describe("reading the outputs", () => {
  it("knows the default output by its device, not the default entry", () => {
    const snapshot = outputSnapshot([defaultTo(airpods), speakers, airpods]);
    expect(snapshot).toEqual({ labelled: true, current: "g-airpods", present: ["g-speakers", "g-airpods"] });
  });

  it("acts when the default moves to a device that was already there", () => {
    const before = outputSnapshot([defaultTo(airpods), speakers, airpods]);
    // AirPods still listed (connected to the phone), but the Mac fell back to its speakers.
    expect(shouldSilence(before, outputSnapshot([defaultTo(speakers), speakers, airpods]))).toBe(true);
  });

  it("does nothing when only another device comes or goes", () => {
    const before = outputSnapshot([defaultTo(airpods), speakers, airpods]);
    expect(shouldSilence(before, outputSnapshot([defaultTo(airpods), airpods]))).toBe(false);
  });
});
