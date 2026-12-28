// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useRef } from "react";

/** How long a change of gain takes: quick enough to go unnoticed, slow enough not to click. */
export const EVEN_VOLUME_RAMP_SECONDS = 0.2;

/** One context for the whole app: browsers cap how many can be open, and a new <video> comes with every play. */
let sharedContext: AudioContext | null = null;
/** Each element can be handed to Web Audio only once, so its gain node is kept with it. */
const gains = new WeakMap<HTMLMediaElement, GainNode>();

function audioContext(): AudioContext | null {
  if (sharedContext) return sharedContext;
  const Context =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Context) return null;
  try {
    sharedContext = new Context();
  } catch {
    return null;
  }
  return sharedContext;
}

/** Decibels to the multiplier a GainNode takes. */
export function gainFromDb(db: number): number {
  return 10 ** (db / 20);
}

/**
 * Plays the video at an even loudness (docs/even-volume-plan.md): its sound
 * goes through a GainNode set to the gain the server worked out from the
 * video's loudness. The element's own volume and mute still apply on top, so
 * the slider works as before.
 *
 * Nothing is routed until a gain is actually wanted, and once an element is
 * routed it stays routed (Web Audio has no way back), so turning it off ramps
 * the gain to 1 rather than unplugging anything.
 *
 * Routing happens only while the context is running. An element handed to a
 * suspended context plays in silence, and a silent video is a far worse
 * failure than an uneven one, so until a play lets the context start, the
 * video simply plays as it is.
 *
 * The player remounts its <video> per mode, so the element is looked at
 * afresh on every render instead of once.
 */
export function useEvenVolume(
  videoRef: React.RefObject<HTMLVideoElement | null>,
  gainDb: number | null | undefined,
  enabled: boolean,
): void {
  const applied = useRef<{ video: HTMLVideoElement | null; target: number }>({ video: null, target: 1 });
  const target = enabled && gainDb != null && Number.isFinite(gainDb) ? gainFromDb(gainDb) : 1;

  // No dependency list on purpose: the element can change under the same
  // props (a remount for the new mode), and comparing against what was last
  // applied keeps the work to the renders where something changed.
  useEffect(() => {
    const video = videoRef.current;
    const last = applied.current;
    if (video === last.video && target === last.target) return;

    // The element before this one has gone from the page: let its nodes go.
    if (last.video && last.video !== video && !last.video.isConnected) {
      gains.get(last.video)?.disconnect();
      gains.delete(last.video);
    }
    applied.current = { video, target };
    if (!video) return;

    const existing = gains.get(video);
    if (existing) {
      ramp(existing, target);
      return;
    }
    // Leaving an unrouted element alone is the same as a gain of 1.
    if (target === 1) return;
    const ctx = audioContext();
    if (!ctx) return;
    route(ctx, video, () => applied.current.target);
  });

  // Browsers start a context suspended until there's a gesture; a play is
  // one, so each play tries again, and routes the element if that was all
  // that was missing.
  useEffect(() => {
    const onPlay = () => {
      const video = videoRef.current;
      if (!video || (applied.current.target === 1 && !gains.has(video))) return;
      const ctx = audioContext();
      if (!ctx) return;
      if (gains.has(video)) {
        if (ctx.state === "suspended") void ctx.resume().catch(() => {});
        return;
      }
      route(ctx, video, () => applied.current.target);
    };
    // Captured at the document, because the element itself is swapped out
    // under this hook; `play` doesn't bubble, so capture it is.
    document.addEventListener("play", onPlay, true);
    return () => document.removeEventListener("play", onPlay, true);
  }, [videoRef]);
}

/** Hands the element to Web Audio once the context runs, ramping to whatever gain is wanted by then. */
function route(ctx: AudioContext, video: HTMLVideoElement, target: () => number): void {
  const connect = () => {
    if (gains.has(video) || ctx.state !== "running") return;
    try {
      const source = ctx.createMediaElementSource(video);
      const gain = ctx.createGain();
      gain.gain.value = 1;
      source.connect(gain).connect(ctx.destination);
      gains.set(video, gain);
      ramp(gain, target());
    } catch {
      // Already routed elsewhere, or the browser refused: it plays as it is.
    }
  };
  if (ctx.state === "running") connect();
  else void ctx.resume().then(connect, () => {});
}

function ramp(gain: GainNode, target: number): void {
  const now = gain.context.currentTime;
  const param = gain.gain;
  param.cancelScheduledValues(now);
  param.setValueAtTime(param.value, now);
  param.linearRampToValueAtTime(target, now + EVEN_VOLUME_RAMP_SECONDS);
}

/** For tests: forget the shared context, so each starts from nothing. */
export function resetEvenVolumeForTest(): void {
  sharedContext = null;
}
