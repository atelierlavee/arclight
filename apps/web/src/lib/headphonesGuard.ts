// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useRef } from "react";
import { usePlaybackSwitch } from "./playerPrefs";
import { useToast } from "./toast";

/**
 * The headphones guard (docs/headphones-guard-plan.md): when the sound output
 * changes while something plays — AirPods back in the case, a cable pulled —
 * everything pauses and mutes before the speakers can carry it across the
 * room.
 *
 * Where the browser names the outputs (the Mac app, once it grants the
 * media-device permission), the guard knows which output is the default and
 * acts only when that one goes. Where it doesn't, it can't tell a disconnect
 * from a connect, so it acts on any change while something plays: a pause
 * you didn't need is harmless, sound from the speakers is not.
 */

/** What the outputs looked like the last time they were listed. */
export type OutputSnapshot = {
  /** Whether the browser gave the outputs names; without them nothing below can be trusted. */
  labelled: boolean;
  /** The default output, or null when unknown. */
  current: string | null;
  /** Every output present. */
  present: string[];
};

/** The same device whatever entry lists it: Chrome repeats the default as "Default - <name>". */
function deviceKey(device: MediaDeviceInfo): string {
  if (device.groupId) return device.groupId;
  return device.label.replace(/^Default - /, "");
}

export function outputSnapshot(devices: MediaDeviceInfo[]): OutputSnapshot {
  const outputs = devices.filter((d) => d.kind === "audiooutput");
  const labelled = outputs.some((d) => d.label !== "");
  if (!labelled) return { labelled: false, current: null, present: [] };
  const named = outputs.find((d) => d.deviceId === "default") ?? outputs[0];
  return {
    labelled: true,
    current: named ? deviceKey(named) : null,
    present: [...new Set(outputs.filter((d) => d.deviceId !== "default").map(deviceKey))],
  };
}

/**
 * Whether a change of outputs should stop playback. With names on both sides:
 * only when the default output changed, and not to a device that has just
 * arrived — that's headphones being connected, which is never a risk.
 */
export function shouldSilence(before: OutputSnapshot | null, after: OutputSnapshot): boolean {
  if (!before || !before.labelled || !after.labelled) return true;
  if (before.current === after.current) return false;
  const connected = after.current !== null && !before.present.includes(after.current);
  return !connected;
}

/** Every <video> and <audio> on the page that could be making a sound right now. */
function audibleMedia(): HTMLMediaElement[] {
  return [...document.querySelectorAll<HTMLMediaElement>("video, audio")].filter(
    (media) => !media.paused && !media.ended && !media.muted && media.volume > 0,
  );
}

/**
 * Pauses and mutes every <video> and <audio> on the page. Muted as well as
 * paused, so pressing play again doesn't go straight out of the speakers;
 * the player follows the element's own mute through its volumechange
 * handling.
 */
export function silenceAllMedia(): void {
  document.querySelectorAll<HTMLMediaElement>("video, audio").forEach((media) => {
    media.muted = true;
    if (!media.paused) media.pause();
  });
}

async function listOutputs(): Promise<OutputSnapshot | null> {
  try {
    return outputSnapshot(await navigator.mediaDevices.enumerateDevices());
  } catch {
    return null;
  }
}

/** Mounted once, in the app shell. */
export function useHeadphonesGuard(): void {
  const enabled = usePlaybackSwitch("headphonesGuard");
  const { toast } = useToast();
  const toastRef = useRef(toast);
  toastRef.current = toast;

  useEffect(() => {
    const devices = typeof navigator !== "undefined" ? navigator.mediaDevices : undefined;
    if (!enabled || !devices?.addEventListener) return;

    let cancelled = false;
    let last: OutputSnapshot | null = null;
    void listOutputs().then((snapshot) => {
      if (!cancelled && last === null) last = snapshot;
    });

    const onChange = async () => {
      // Read before anything is awaited: the system may pause a player on its
      // own (iPhone does when AirPods come out), and what matters is what was
      // playing when the output moved.
      const wasPlaying = audibleMedia().length > 0;
      const before = last;
      const after = await listOutputs();
      if (cancelled) return;
      if (after) last = after;
      if (!wasPlaying) return;
      if (after && !shouldSilence(before, after)) return;
      silenceAllMedia();
      toastRef.current({ title: "Paused: headphones disconnected", variant: "info" });
    };

    devices.addEventListener("devicechange", onChange);
    return () => {
      cancelled = true;
      devices.removeEventListener("devicechange", onChange);
    };
  }, [enabled]);
}
