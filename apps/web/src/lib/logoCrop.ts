// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import type { CSSProperties } from "react";
import type { LogoCrop } from "./mediaItemApi";

export type Size = { width: number; height: number };

/**
 * Where the playing <video> sits when its watermark strip is cropped off.
 *
 * The element is shrunk to exactly the part of the picture that is kept,
 * centred in the frame, and the picture is drawn at its usual size inside it
 * (object-fit: cover, pinned to the far edge), so the strip simply falls
 * outside the element. Nothing is stretched or zoomed: the picture gets a
 * little shorter (or narrower) and the black bars a little thicker.
 *
 * Shrinking the element, rather than clipping it, keeps everything the
 * browser draws inside the video above the strip too: subtitles sit on the
 * picture that's left, and the mini player's own control bar isn't cut off.
 *
 * Null until both sizes are known (before the video's metadata arrives).
 */
export function logoCropStyle(crop: Pick<LogoCrop, "edge" | "fraction">, frame: Size, video: Size): CSSProperties | null {
  if (!(frame.width > 0 && frame.height > 0 && video.width > 0 && video.height > 0)) return null;
  if (!(crop.fraction > 0 && crop.fraction < 1)) return null;
  // The picture as object-fit: contain would draw it.
  const scale = Math.min(frame.width / video.width, frame.height / video.height);
  const width = video.width * scale;
  const height = video.height * scale;
  const vertical = crop.edge === "top" || crop.edge === "bottom";
  const keptWidth = vertical ? width : width * (1 - crop.fraction);
  const keptHeight = vertical ? height * (1 - crop.fraction) : height;
  const objectPosition = { top: "center bottom", bottom: "center top", left: "right center", right: "left center" }[crop.edge];
  return {
    left: (frame.width - keptWidth) / 2,
    top: (frame.height - keptHeight) / 2,
    width: keptWidth,
    height: keptHeight,
    objectFit: "cover",
    objectPosition,
  };
}
