// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { SkipForward, Sparkles, Square } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * The one piece of chrome a best-bits session shows: what it is doing, how
 * many videos are left, and the two things you might want — skip, or stop.
 * Fades with the rest of the player controls.
 */
export function LeanBackBar({
  remaining,
  visible,
  onSkip,
  onStop,
}: {
  remaining: number;
  visible: boolean;
  onSkip: () => void;
  onStop: () => void;
}) {
  return (
    <div
      className={cn(
        "absolute left-1/2 top-3 z-20 flex -translate-x-1/2 items-center gap-1 rounded-full bg-black/70 py-1 pl-3 pr-1 text-xs text-white backdrop-blur-sm transition-opacity duration-300",
        visible ? "opacity-100" : "pointer-events-none opacity-0",
      )}
    >
      <Sparkles className="size-3.5" />
      <span className="mr-1 whitespace-nowrap">
        Best bits
        {` · ${remaining} left`}
      </span>
      <button
        type="button"
        onClick={onSkip}
        aria-label={remaining > 0 ? "Skip to the next video" : "End best bits"}
        title={remaining > 0 ? "Next video" : "End best bits"}
        className="flex size-7 items-center justify-center rounded-full transition-colors hover:bg-white/20"
      >
        <SkipForward className="size-3.5" />
      </button>
      <button
        type="button"
        onClick={onStop}
        aria-label="Stop best bits"
        title="Stop best bits — the video keeps playing"
        className="flex size-7 items-center justify-center rounded-full transition-colors hover:bg-white/20"
      >
        <Square className="size-3 fill-current" />
      </button>
    </div>
  );
}
