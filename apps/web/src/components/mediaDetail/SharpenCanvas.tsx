// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useRef, useState } from "react";
import { createSharpener, videoPrimaries } from "@/lib/sharpen/renderer";
import { drawnSize, PaceMeter } from "@/lib/sharpen/when";

/** Whether this browser can sharpen at all: it has to say when each frame is shown. */
export function canSharpen(): boolean {
  return (
    typeof HTMLVideoElement !== "undefined" &&
    "requestVideoFrameCallback" in HTMLVideoElement.prototype &&
    typeof WebGL2RenderingContext !== "undefined"
  );
}

/**
 * The sharpened picture, drawn over the playing video. The video carries on
 * underneath with the sound and the clock; clicks go through to it, and
 * taking this away at any moment just shows the original.
 */
export function SharpenCanvas({
  videoRef,
  hidden,
  style,
  onFailed,
  onTooSlow,
}: {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  /** Hold to compare: the original shows, and drawing goes on behind it. */
  hidden: boolean;
  /** The video's own crop and picture settings, so the two line up exactly. */
  style: React.CSSProperties;
  /** WebGL isn't there, or was lost. */
  onFailed: () => void;
  onTooSlow: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [drawn, setDrawn] = useState(false);
  const callbacks = useRef({ onFailed, onTooSlow });
  useEffect(() => {
    callbacks.current = { onFailed, onTooSlow };
  });

  useEffect(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas) return;
    const sharpener = createSharpener(canvas);
    if (!sharpener) {
      callbacks.current.onFailed();
      return;
    }
    const pace = new PaceMeter();
    let handle = 0;
    let stopped = false;
    // The same for the whole video, so asked for once, at the first frame.
    let primaries: string | null | undefined;

    const draw = () => {
      // 2 is having a frame to show; before that there is nothing to draw.
      if (stopped || video.readyState < 2 || !video.videoWidth) return;
      const source = { width: video.videoWidth, height: video.videoHeight };
      const density = window.devicePixelRatio || 1;
      const output = drawnSize(source, {
        width: Math.min(canvas.clientWidth, window.screen.width || Infinity) * density,
        height: Math.min(canvas.clientHeight, window.screen.height || Infinity) * density,
      }, getComputedStyle(canvas).objectFit);
      if (output.width < 1 || output.height < 1) return;
      try {
        if (primaries === undefined) primaries = videoPrimaries(video);
        sharpener.draw(video, source, output, primaries);
        setDrawn(true);
      } catch {
        stopped = true;
        callbacks.current.onFailed();
      }
    };

    const onFrame = (_now: number, frame: VideoFrameCallbackMetadata) => {
      if (stopped) return;
      draw();
      // Faster than normal speed, or in a hidden window, frames are missed
      // for reasons that aren't ours.
      if (video.playbackRate > 1 || document.hidden) pace.reset();
      else if (pace.frame(frame.presentedFrames)) {
        stopped = true;
        callbacks.current.onTooSlow();
        return;
      }
      handle = video.requestVideoFrameCallback(onFrame);
    };
    handle = video.requestVideoFrameCallback(onFrame);
    // Already paused on a frame: none is coming to draw.
    draw();

    const reset = () => pace.reset();
    const onLost = (event: Event) => {
      event.preventDefault();
      stopped = true;
      callbacks.current.onFailed();
    };
    video.addEventListener("seeking", reset);
    video.addEventListener("pause", reset);
    canvas.addEventListener("webglcontextlost", onLost);
    const resized = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(draw);
    resized?.observe(canvas);
    return () => {
      stopped = true;
      video.cancelVideoFrameCallback(handle);
      video.removeEventListener("seeking", reset);
      video.removeEventListener("pause", reset);
      canvas.removeEventListener("webglcontextlost", onLost);
      resized?.disconnect();
      sharpener.dispose();
    };
  }, [videoRef]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden
      data-testid="sharpen"
      style={{ ...style, opacity: drawn && !hidden ? 1 : 0 }}
      className="discreet-exempt pointer-events-none absolute inset-0 h-full w-full object-contain"
    />
  );
}
