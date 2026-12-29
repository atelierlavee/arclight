// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useRef, useState } from "react";
import type { MediaItemDetail } from "@/lib/mediaItemApi";
import {
  readRate,
  readSkipSeconds,
  readVolume,
  writeRate,
  writeSkipSeconds,
  writeVolume,
} from "@/lib/playerPrefs";
import { MIN_RESUMABLE_SECONDS } from "./playerUtils";

export type PlayerMode = "preview" | "playing";

/**
 * Where the action starts is asked for alongside the chapters, and can
 * arrive a moment after playback has begun. Past this far into a play from
 * the start, a late answer no longer moves it: you're already watching.
 */
const LATE_ACTION_SECONDS = 5;

/**
 * The <video> element's playback: starting it, seeking, volume, speed and the
 * skip interval, plus the element events that keep React in step with it.
 */
export function useVideoPlayback({
  videoRef,
  item,
  mode,
  setMode,
  revealPlayerControls,
  autoPlay,
  resume,
  startAt,
  itemId,
  resolveStart,
  startAtAction = false,
  actionStart = null,
  actionKnown = false,
  cuts,
}: {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  item: MediaItemDetail | undefined;
  mode: PlayerMode;
  setMode: (mode: PlayerMode) => void;
  revealPlayerControls: () => void;
  autoPlay: boolean;
  resume: boolean;
  /** Where an autoplay starts, when asked for a particular moment. Wins over resume. */
  startAt?: number;
  /** The item the modal was asked to show, which autoPlay and resume apply to. */
  itemId: number;
  /** Lets a best-bits session move an autoplay's start to the clip it plays. */
  resolveStart?: (item: MediaItemDetail, requested: number) => number;
  /** "Start at the action" is on: a play from the start begins at `actionStart`. */
  startAtAction?: boolean;
  /** Where the action starts in the video being viewed, or null. */
  actionStart?: number | null;
  /** Whether `actionStart` has been asked for and answered. */
  actionKnown?: boolean;
  /**
   * Your cut (useCuts.ts), read when a jump happens: a start inside a cut
   * moves past it, and skipping counts only what you get to see.
   */
  cuts?: React.RefObject<{ startAt: (s: number) => number; skipFrom: (s: number, delta: number) => number } | null>;
}) {
  const [currentTime, setCurrentTime] = useState(0);
  const [seeked, setSeeked] = useState(false);
  const [muted, setMuted] = useState(true);
  // Read once on mount rather than on every render — these are re-applied to
  // the element imperatively, so React never needs to re-render for them.
  const [rate, setRate] = useState(readRate);
  const [showRates, setShowRates] = useState(false);
  const [showSkipOptions, setShowSkipOptions] = useState(false);
  const volumeRef = useRef(readVolume());
  /** How far the arrow keys and the skip buttons jump — read from prefs. */
  const skipSeconds = useRef(readSkipSeconds());
  const startPosition = useRef(0);
  const autoPlayTriggered = useRef(false);
  /** This play started from the top while the action point was still unknown. */
  const awaitingAction = useRef(false);

  function skip(seconds: number) {
    const video = videoRef.current;
    if (!video) return;
    const limit = Number.isFinite(video.duration) ? video.duration : Infinity;
    video.currentTime = Math.min(
      limit,
      Math.max(0, cuts?.current?.skipFrom(video.currentTime, seconds) ?? video.currentTime + seconds),
    );
  }

  function seekTo(seconds: number) {
    const video = videoRef.current;
    if (!video) return;
    video.currentTime = seconds;
    setCurrentTime(seconds);
    revealPlayerControls();
  }

  function togglePlay() {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) void video.play().catch(() => {});
    else video.pause();
  }

  function applyRate(next: number) {
    setRate(next);
    writeRate(next);
    setShowRates(false);
    if (videoRef.current) videoRef.current.playbackRate = next;
  }

  function applySkipSeconds(next: number) {
    skipSeconds.current = next;
    writeSkipSeconds(next);
    setShowSkipOptions(false);
  }

  function nudgeVolume(delta: number) {
    const video = videoRef.current;
    if (!video) return;
    const next = Math.min(1, Math.max(0, video.volume + delta));
    video.volume = next;
    volumeRef.current = next;
    writeVolume(next);
    // Raising the volume on a muted video should actually be audible.
    if (next > 0 && video.muted) {
      video.muted = false;
      setMuted(false);
    }
  }

  function toggleMuted() {
    const video = videoRef.current;
    if (!video) return;
    video.muted = !video.muted;
    setMuted(video.muted);
  }

  /**
   * Where a play "from the start" really starts: the action, when Start at
   * the action is on and the point is known. Resume, a requested moment and
   * chapter jumps never come through here, so they always win.
   */
  function startFromTheTop() {
    if (startAtAction && actionStart !== null) {
      startPlaying(actionStart);
      return;
    }
    startPlaying(0);
    // Not known yet: start at 0, and move once it arrives (below).
    awaitingAction.current = startAtAction && !actionKnown;
  }

  /** Starts playing; a start at 0 is a play from the top, which may begin at the action. */
  function playFromStart(positionSeconds: number) {
    if (positionSeconds === 0) startFromTheTop();
    else startPlaying(positionSeconds);
  }

  // The action point arrived after a play from the top began: move there,
  // unless it has been running a while or was moved since.
  useEffect(() => {
    if (!awaitingAction.current || !actionKnown) return;
    awaitingAction.current = false;
    if (actionStart === null || !startAtAction || startPosition.current !== 0) return;
    const video = videoRef.current;
    if (video && video.currentTime > LATE_ACTION_SECONDS) return;
    startPosition.current = actionStart;
    // Before the file's metadata is in, handleLoadedMetadata seeks there itself.
    if (video && video.readyState >= 1) {
      video.currentTime = actionStart;
      setCurrentTime(actionStart);
    }
    // videoRef is a ref; only the answer arriving should run this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actionKnown, actionStart, startAtAction]);

  function startPlaying(positionSeconds: number) {
    // A direct start (a chapter, a moment) is never moved by a late answer.
    awaitingAction.current = false;
    startPosition.current = positionSeconds;
    setMode("playing");
    setMuted(false);

    const video = videoRef.current;
    if (video) {
      video.currentTime = positionSeconds;
      video.muted = false;
      void video.play().catch(() => {});
    }
  }

  // Hero "Play" arrives with autoPlay set — skip the muted preview entirely.
  useEffect(() => {
    if (
      autoPlay &&
      item?.itemType === "video" &&
      // The requested item, not whatever was showing when the request
      // arrived: a new one is still loading for a render or two.
      item.id === itemId &&
      !autoPlayTriggered.current
    ) {
      autoPlayTriggered.current = true;
      const requested =
        startAt !== undefined && (!item.durationSeconds || startAt < item.durationSeconds)
          ? startAt
          : resume && item.lastPositionSeconds > MIN_RESUMABLE_SECONDS
            ? item.lastPositionSeconds
            : 0;
      const start = resolveStart ? resolveStart(item, requested) : requested;
      // A requested moment wins even at 0; otherwise a start at 0 is a play from the top.
      if (startAt === undefined && start === 0) startFromTheTop();
      else startPlaying(start);
    }
    // startPlaying is rebuilt every render; only these inputs should run it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoPlay, item, itemId, resume, startAt]);

  function handleLoadedMetadata() {
    const video = videoRef.current;
    if (!video || !item) return;

    // `key={mode}` mounts a brand-new element when the preview gives way to
    // real playback, so anything set imperatively is gone by this point.
    // Re-applying here is what makes volume and speed survive that swap —
    // and carry over to the next video you open.
    video.volume = volumeRef.current;
    video.playbackRate = rate;

    // The preview clip already starts where it should, so only real playback
    // needs to seek (and stays hidden until that seek lands).
    if (mode === "playing") {
      video.currentTime = cuts?.current?.startAt(startPosition.current) ?? startPosition.current;
      return; // revealed by onSeeked
    }
    setSeeked(true);
  }

  // The native controls have their own volume slider, so the element is the
  // source of truth — this just records what it settles on.
  function handleVolumeChange() {
    const video = videoRef.current;
    if (!video || mode !== "playing") return;
    if (video.volume !== volumeRef.current) {
      volumeRef.current = video.volume;
      writeVolume(video.volume);
    }
    setMuted(video.muted);
  }

  return {
    currentTime,
    setCurrentTime,
    seeked,
    setSeeked,
    muted,
    setMuted,
    rate,
    showRates,
    setShowRates,
    showSkipOptions,
    setShowSkipOptions,
    skipSeconds,
    startPosition,
    autoPlayTriggered,
    skip,
    seekTo,
    togglePlay,
    applyRate,
    applySkipSeconds,
    nudgeVolume,
    toggleMuted,
    startPlaying,
    playFromStart,
    handleLoadedMetadata,
    handleVolumeChange,
  };
}
