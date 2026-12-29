// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useRef, useState } from "react";
import { cutAt, reachesEnd, skipOverCuts, startOutsideCuts, type Cut } from "@/lib/cuts";

/** How long "Skipped 4:10 · Undo" stays up. */
const NOTE_MS = 6000;
/**
 * How far ahead to look: about a frame. A jump made only once the cut has
 * begun can leave its first frame on screen while the video seeks.
 */
const AHEAD_SECONDS = 0.04;

/**
 * Your cut while playing: jumps over each cut as playback reaches it.
 *
 * Checked on every animation frame, because the video only reports its time
 * about four times a second and a cut found late shows a flash of what was
 * cut. Its own time events are listened to as well: a hidden window gets no
 * animation frames, and picture in picture plays on there.
 */
export function useCuts({
  videoRef,
  videoId,
  cuts,
  active,
  duration,
}: {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  videoId: number;
  cuts: Cut[];
  /** Real playback on this screen: a TV plays the file itself. */
  active: boolean;
  duration: number;
}) {
  // Both by video, so another one starts back on Your cut with nothing said.
  const [fullFor, setFullFor] = useState<number | null>(null);
  const [skipped, setSkipped] = useState<{ videoId: number; cut: Cut } | null>(null);
  const full = fullFor === videoId;
  const applied = active && !full;
  /** The one cut being played because it was asked for; over once playback leaves it. */
  const allowed = useRef<number | null>(null);

  const inForce = () => (applied ? cuts.filter((cut) => cut.id !== allowed.current) : []);

  const check = useRef(() => {});
  useEffect(() => {
    check.current = () => {
      const video = videoRef.current;
      // Before the file's details are in, the clock says 0 wherever the play
      // is about to start.
      if (!applied || !video || video.ended || video.readyState < 1) return;
      const cut = cutAt(cuts, video.currentTime) ?? cutAt(cuts, video.currentTime + AHEAD_SECONDS);
      if (allowed.current !== null && cut?.id !== allowed.current) allowed.current = null;
      if (!cut || cut.id === allowed.current) return;
      // To the very end, so the video finishes as it would have: end card,
      // watched, next in the queue.
      video.currentTime = reachesEnd(cut, duration) ? video.duration || duration : cut.endSeconds;
      setSkipped({ videoId, cut });
    };
  });

  const watching = applied && cuts.length > 0;
  useEffect(() => {
    const video = videoRef.current;
    if (!watching || !video) return;
    let frame = 0;
    const tick = () => {
      if (!video.paused) check.current();
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    const onTime = () => {
      if (!video.paused) check.current();
    };
    video.addEventListener("timeupdate", onTime);
    return () => {
      cancelAnimationFrame(frame);
      video.removeEventListener("timeupdate", onTime);
    };
  }, [watching, videoRef, videoId]);

  useEffect(() => {
    allowed.current = null;
  }, [videoId]);

  useEffect(() => {
    if (!skipped) return;
    const timer = setTimeout(() => setSkipped(null), NOTE_MS);
    return () => clearTimeout(timer);
  }, [skipped]);

  return {
    full,
    setFull: (on: boolean) => {
      setFullFor(on ? videoId : null);
      setSkipped(null);
    },
    /** The cut just jumped over, while its note is up. */
    skipped: skipped?.videoId === videoId ? skipped.cut : null,
    /** Going somewhere on purpose: a cut there plays this once. */
    allowAt: (seconds: number) => {
      allowed.current = cutAt(cuts, seconds)?.id ?? null;
      setSkipped(null);
    },
    /** Where a start, a resume or a jump that can't have meant the cut goes. */
    startAt: (seconds: number) => startOutsideCuts(inForce(), seconds, duration),
    skipFrom: (seconds: number, delta: number) => skipOverCuts(inForce(), seconds, delta),
    undo: () => {
      const video = videoRef.current;
      if (!video || !skipped) return;
      allowed.current = skipped.cut.id;
      video.currentTime = skipped.cut.startSeconds;
      void video.play().catch(() => {});
      setSkipped(null);
    },
  };
}
