// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useLayoutEffect, useRef } from "react";
import { isDigitKey, isTypingTarget } from "./playerUtils";

export type PlayerKeyboardOptions = {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  mode: "preview" | "playing";
  mini: boolean;
  cinema: boolean;
  isVideo: boolean;
  queueOpen: boolean;
  skipSeconds: React.RefObject<number>;
  onClose: () => void;
  setCinema: React.Dispatch<React.SetStateAction<boolean>>;
  setQueueChoice: (open: boolean) => void;
  togglePlay: () => void;
  skip: (seconds: number) => void;
  nudgeVolume: (delta: number) => void;
  toggleFullscreen: () => void;
  toggleMuted: () => void;
  togglePictureInPicture: () => Promise<void>;
  /** The fire button: marks the current moment as hot. */
  addFireMark?: () => void;
  countO: () => void;
  cycleSubtitles: () => void;
  jumpToBestPart: () => void;
  /** To the next (1) or previous (-1) named position on the seek bar. */
  jumpToPosition: (direction: 1 | -1) => void;
  toggleContactSheet: () => void;
  /** More like this moment; absent when it can't be used here. */
  toggleSimilarMoments?: () => void;
  seekTo: (seconds: number) => void;
};

/** The player's keyboard shortcuts, listened for on the window. */
export function usePlayerKeyboard(options: PlayerKeyboardOptions) {
  // The handler is rebuilt every render and read through a ref, so it always
  // sees the current mode, item and callbacks — a dependency list here kept
  // missing one and replaying a stale closure. Only the listener is stable.
  const keyHandler = useRef<(e: KeyboardEvent) => void>(() => {});
  useLayoutEffect(() => {
    const {
      videoRef,
      mode,
      mini,
      cinema,
      isVideo,
      queueOpen,
      skipSeconds,
      onClose,
      setCinema,
      setQueueChoice,
      togglePlay,
      skip,
      nudgeVolume,
      toggleFullscreen,
      toggleMuted,
      togglePictureInPicture,
      addFireMark,
      countO,
      cycleSubtitles,
      jumpToBestPart,
      jumpToPosition,
      toggleContactSheet,
      toggleSimilarMoments,
      seekTo,
    } = options;
    keyHandler.current = (e: KeyboardEvent) => {
      // Escape closes even from inside an input — it's the way out of a
      // field you opened by accident.
      if (e.key === "Escape") {
        if (cinema) {
          setCinema(false);
          return;
        }
        onClose();
        return;
      }
      if (isTypingTarget(e.target)) return;
      // ⌘[ and ⌘] are Back and Forward (the Mac app's History menu), not the
      // position jumps on plain [ and ].
      if ((e.metaKey || e.ctrlKey) && (e.key === "[" || e.key === "]")) return;

      // Handled above the guard below because the queue is worth seeing while
      // the preview is still running — that is when you are deciding what to
      // line up next, not once something is already playing.
      if (e.key === "q" || e.key === "Q") {
        if (!mini && !cinema && isVideo) {
          e.preventDefault();
          setQueueChoice(!queueOpen);
        }
        return;
      }

      // Like the queue: worth having from the preview, before anything plays.
      if (e.key === "g" || e.key === "G") {
        if (!mini && isVideo) {
          e.preventDefault();
          toggleContactSheet();
        }
        return;
      }

      // Every shortcut below drives the video, so there's nothing to do
      // while the muted preview is showing.
      if (mode !== "playing") return;

      // The browser's own controls already handle arrows and space once the
      // video itself has focus. Handling them again here would seek twice
      // per press.
      // The browser's own controls handle arrows and space once the video has
      // focus; these keys have no native binding, so they still have to reach
      // this handler from there.
      if (
        e.target === videoRef.current &&
        e.key !== "f" &&
        e.key !== "m" &&
        e.key !== "c" &&
        e.key !== "i" &&
        e.key !== "b" &&
        e.key !== "x" &&
        e.key !== "o" &&
        e.key !== "s" &&
        e.key !== "h" &&
        e.key !== "v" &&
        e.key !== "[" &&
        e.key !== "]" &&
        !isDigitKey(e.key)
      )
        return;

      switch (e.key) {
        case " ":
        case "k":
          // Space also scrolls this modal's overflow container and re-clicks
          // whichever button was last focused — the modal is full of them.
          e.preventDefault();
          if (e.target instanceof HTMLElement) e.target.blur();
          togglePlay();
          break;
        case "ArrowLeft":
          e.preventDefault();
          skip(-skipSeconds.current);
          break;
        case "ArrowRight":
          e.preventDefault();
          skip(skipSeconds.current);
          break;
        case "ArrowUp":
          e.preventDefault();
          nudgeVolume(0.1);
          break;
        case "ArrowDown":
          e.preventDefault();
          nudgeVolume(-0.1);
          break;
        case "f":
          toggleFullscreen();
          break;
        case "m":
          toggleMuted();
          break;
        case "c":
          if (!mini) setCinema((active) => !active);
          break;
        case "i":
          void togglePictureInPicture();
          break;
        // B was the bookmark key; bookmarks became fire marks, and the old
        // habit keeps working.
        case "b":
        case "x":
          addFireMark?.();
          break;
        case "o":
          countO();
          break;
        case "s":
          cycleSubtitles();
          break;
        case "h":
          jumpToBestPart();
          break;
        case "v":
          // ⌘V is paste.
          if (!e.metaKey && !e.ctrlKey) toggleSimilarMoments?.();
          break;
        case "[":
          e.preventDefault();
          jumpToPosition(-1);
          break;
        case "]":
          e.preventDefault();
          jumpToPosition(1);
          break;
        default:
          // 0–9 jump to that tenth of the video, as on YouTube: 5 is
          // halfway, 0 is the start. Read from the element rather than the
          // item, since the element's duration is what a seek is bounded by.
          if (isDigitKey(e.key)) {
            const video = videoRef.current;
            const duration = video?.duration;
            if (video && duration && Number.isFinite(duration)) {
              e.preventDefault();
              seekTo((Number(e.key) / 10) * duration);
            }
          }
          break;
      }
    };
  });
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => keyHandler.current(e);
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}
