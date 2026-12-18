// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useRef } from "react";
import type { MediaItemDetail } from "@/lib/mediaItemApi";
import { endLeanBack, useLeanBackSession } from "@/lib/leanBack";

/**
 * The player's half of a best-bits session (lib/leanBack.ts).
 *
 * Split in two because the pieces are needed at different points in the
 * modal: where a video starts has to be known before playback begins, and
 * moving on needs the queue, which is set up after it.
 */
export function useLeanBackStart() {
  const session = useLeanBackSession();
  /** Where the current clip stops, for the item it belongs to; `index` is its place among a best-bits video's clips. */
  const clipEnd = useRef<{ id: number; at: number; index?: number } | null>(null);

  /** The position a video should start from; the requested one outside a clip session. */
  function resolveStart(item: MediaItemDetail, requested: number): number {
    const bits = session?.clips?.[item.id];
    if (bits?.length) {
      clipEnd.current = { id: item.id, at: bits[0].end, index: 0 };
      return bits[0].start;
    }
    clipEnd.current = null;
    return requested;
  }

  return { session, clipEnd, resolveStart };
}

export function useLeanBackDriver({
  session,
  clipEnd,
  item,
  mode,
  mini,
  cinema,
  setCinema,
  currentTime,
  nextQueuedId,
  playNextQueued,
  videoRef,
}: {
  session: ReturnType<typeof useLeanBackSession>;
  clipEnd: React.RefObject<{ id: number; at: number; index?: number } | null>;
  item: MediaItemDetail | undefined;
  mode: "preview" | "playing";
  mini: boolean;
  cinema: boolean;
  setCinema: (cinema: boolean) => void;
  currentTime: number;
  nextQueuedId: number | undefined;
  playNextQueued: () => void;
  videoRef: React.RefObject<HTMLVideoElement | null>;
}) {
  // Cinema once, when the session's first video starts. Not forced after
  // that: leaving cinema mode is a choice the session should respect.
  const cinemaApplied = useRef(false);
  useEffect(() => {
    if (!session) {
      cinemaApplied.current = false;
      return;
    }
    if (mode === "playing" && !mini && !cinema && !cinemaApplied.current) {
      cinemaApplied.current = true;
      setCinema(true);
    }
  }, [session, mode, mini, cinema, setCinema]);

  /** On to the next video, or the end of the session when there is none. */
  function advance() {
    clipEnd.current = null;
    if (nextQueuedId !== undefined) {
      playNextQueued();
    } else {
      videoRef.current?.pause();
      endLeanBack();
    }
  }

  // The clip is over: the video's next best bit, or the next video.
  useEffect(() => {
    const end = clipEnd.current;
    if (!session || !end || !item || end.id !== item.id || mode !== "playing") return;
    if (currentTime < end.at) return;
    const bits = session?.clips?.[item.id];
    const next = end.index !== undefined ? bits?.[end.index + 1] : undefined;
    if (next && videoRef.current) {
      clipEnd.current = { id: item.id, at: next.end, index: end.index! + 1 };
      videoRef.current.currentTime = next.start;
      return;
    }
    advance();
    // advance is rebuilt every render; only the clock should run this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentTime]);

  return { advance };
}
