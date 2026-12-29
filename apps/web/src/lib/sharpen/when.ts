// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

/**
 * When Sharpen draws over a video, kept apart from the drawing so each rule
 * can be read, and tested, on its own.
 */

/** Videos up to this on their short side: 480p and 720p, upright ones too. HD is left alone. */
export const SHARPEN_MAX_LINES = 720;
/** Shown less than this much larger than it is, there is nothing to rebuild. */
const MIN_ENLARGED = 1.05;

export type Size = { width: number; height: number };

/** What Sharpen is doing for a video, or why it isn't. */
export type SharpenState = "on" | "off" | "hd" | "small" | "subtitles" | "elsewhere" | "slow" | "unsupported";

export function sharpenState(input: {
  /** The switch. */
  setting: boolean;
  /** WebGL 2 and frame callbacks are there, and haven't failed. */
  supported: boolean;
  /** It couldn't keep up with this video. */
  tooSlow: boolean;
  /** Playing somewhere other than the full player: mini, picture in picture, a TV. */
  elsewhere: boolean;
  /** The browser draws subtitles inside the video, so a canvas would cover them. */
  subtitles: boolean;
  /** The file's own size; null until it is known. */
  video: Size | null;
  /** The size it is drawn at, in the screen's own pixels. */
  shown: Size | null;
}): SharpenState {
  if (!input.setting) return "off";
  if (!input.supported) return "unsupported";
  if (input.elsewhere) return "elsewhere";
  const { video, shown } = input;
  if (!video || !shown || !(video.width > 0) || !(video.height > 0)) return "small";
  if (Math.min(video.width, video.height) > SHARPEN_MAX_LINES) return "hd";
  if (input.tooSlow) return "slow";
  if (input.subtitles) return "subtitles";
  return shown.width / video.width >= MIN_ENLARGED ? "on" : "small";
}

/**
 * How large the whole picture is drawn in a box, both in the same pixels.
 * Normally it fits inside. With Hide logo it covers the box, which is only
 * the part that's kept, and the rest falls outside.
 */
export function drawnSize(video: Size, box: Size, fit = "contain"): Size {
  if (!(video.width > 0) || !(video.height > 0)) return { width: 0, height: 0 };
  const across = box.width / video.width;
  const down = box.height / video.height;
  const scale = fit === "cover" ? Math.max(across, down) : Math.min(across, down);
  return { width: Math.round(video.width * scale), height: Math.round(video.height * scale) };
}

/** Frames watched before judging, about two seconds of them. */
const WINDOW_FRAMES = 60;
/** Missing more than this share of a window is a slow one. */
const MISSED_SHARE = 0.25;
/** Slow windows in a row before giving up, so one busy moment doesn't count. */
const SLOW_WINDOWS = 3;

/**
 * Whether drawing keeps up with the video. The browser numbers the frames it
 * shows; a gap between the ones we were called for is a frame we missed.
 */
export class PaceMeter {
  private last: number | null = null;
  private seen = 0;
  private missed = 0;
  private slow = 0;

  /** Starts counting afresh: after a seek, a pause, or while it can't be judged. */
  reset(): void {
    this.last = null;
    this.seen = 0;
    this.missed = 0;
  }

  /** Counts a drawn frame; true once it clearly can't keep up. */
  frame(presented: number): boolean {
    if (this.last !== null && presented > this.last) {
      this.seen += presented - this.last;
      this.missed += presented - this.last - 1;
    }
    this.last = presented;
    if (this.seen < WINDOW_FRAMES) return false;
    this.slow = this.missed / this.seen > MISSED_SHARE ? this.slow + 1 : 0;
    this.seen = 0;
    this.missed = 0;
    return this.slow >= SLOW_WINDOWS;
  }
}
