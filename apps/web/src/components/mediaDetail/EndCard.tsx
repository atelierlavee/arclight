// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { Droplets, Play, X } from "lucide-react";
import { StarRating } from "../StarRating";
import { thumbnailUrl, type MediaItemDetail } from "@/lib/mediaItemApi";
import type { QueueItem } from "@/lib/queue";

/**
 * The card over the end of a video (docs/end-card-rating-plan.md): the video
 * you've just watched, to rate and count while it's fresh, and what's queued
 * next below it when there is something. One card rather than a rating
 * prompt beside the Up next card, so the end of a video never stacks pop-ups.
 */
export function EndCard({
  item,
  next,
  onPlayNext,
  onCountO,
  onClose,
}: {
  item: MediaItemDetail;
  /** What plays next, when something is queued. */
  next: QueueItem | undefined;
  onPlayNext: () => void;
  onCountO: () => void;
  onClose: () => void;
}) {
  return (
    <div
      role="dialog"
      aria-label="End of video"
      className="keep-dark absolute bottom-24 right-4 z-20 w-[min(20rem,calc(100%-2rem))] rounded-lg bg-black/85 p-3 text-white shadow-xl ring-1 ring-white/15 backdrop-blur-md"
    >
      <button
        type="button"
        onClick={onClose}
        aria-label="Close"
        title="Close"
        className="absolute right-1.5 top-1.5 rounded-full p-1 text-white/60 transition-colors hover:bg-white/10 hover:text-white"
      >
        <X className="size-3.5" />
      </button>
      <p className="pr-6 text-[10px] font-semibold uppercase tracking-wider text-white/60">Rate this video</p>
      <p className="mt-1 truncate pr-6 text-sm font-medium">{item.title}</p>
      <div className="mt-2 flex items-center justify-between gap-2">
        <StarRating itemId={item.id} rating={item.rating} size="md" />
        <button
          type="button"
          onClick={onCountO}
          aria-label={`Count one (${item.oCount} so far)`}
          title="Count one (o)"
          className="flex h-8 items-center gap-1.5 rounded-full bg-white/10 px-3 text-xs transition-colors hover:bg-white/20"
        >
          <Droplets className="size-4" />
          {item.oCount > 0 && <span className="tabular-nums">{item.oCount}</span>}
        </button>
      </div>
      {next && (
        <div className="mt-3 flex items-center gap-3 border-t border-white/10 pt-3">
          <img src={thumbnailUrl(next)} alt="" className="size-14 shrink-0 rounded object-cover" />
          <div className="min-w-0 flex-1">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-white/60">Up next</p>
            <p className="mt-1 truncate text-sm font-medium">{next.title}</p>
            <button
              type="button"
              onClick={onPlayNext}
              className="mt-1.5 flex items-center gap-1.5 text-xs font-medium text-white/80 hover:text-white"
            >
              <Play className="size-3.5 fill-current" /> Play next
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
