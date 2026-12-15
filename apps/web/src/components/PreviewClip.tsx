// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useState } from "react";
import { cn } from "@/lib/utils";

/**
 * The preview clip over the poster: muted, looping (or played once, when the
 * caller wants to know it ended), and faded in only once it is actually playing, so the still never blinks to black while it loads.
 */
export function PreviewClip({
  itemId,
  className,
  onEnded,
  onError,
  onProgress,
}: {
  itemId: number;
  /** Extra classes, e.g. where the crop sits (`object-top`). */
  className?: string;
  /** Given, the clip plays once instead of looping, and this is called at its end. */
  onEnded?: () => void;
  /** Called when the clip can't be loaded (no preview made yet, say). */
  onError?: () => void;
  /** How far through the clip it is, 0 to 1, as it plays. */
  onProgress?: (fraction: number) => void;
}) {
  const [ready, setReady] = useState(false);
  return (
    <video
      src={`/api/media-items/${itemId}/preview`}
      muted
      loop={!onEnded}
      autoPlay
      playsInline
      onPlaying={() => setReady(true)}
      onEnded={onEnded}
      onTimeUpdate={
        onProgress &&
        ((event) => {
          const { currentTime, duration } = event.currentTarget;
          if (duration > 0) onProgress(Math.min(1, currentTime / duration));
        })
      }
      onError={onError}
      className={cn(
        "sensitive absolute inset-0 size-full object-cover transition-opacity duration-300",
        ready ? "opacity-100" : "opacity-0",
        className,
      )}
    />
  );
}
