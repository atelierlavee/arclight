// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useState } from "react";
import type { MediaCardItem } from "@/components/MediaCard";
import { PreviewClip } from "@/components/PreviewClip";
import { useAppearance } from "@/lib/appearance";
import { useCardShortcuts } from "@/lib/cardShortcuts";
import { framingStyle, thumbnailUrl } from "@/lib/mediaItemApi";
import { formatDuration } from "@/lib/utils";

/** Dwell before a row's preview starts, matching the grid tiles. */
const PREVIEW_DELAY_MS = 450;

/**
 * One record in the list view: the thumbnail on the left; the title, year and
 * running time, and the start of the description on the right. Same click, menu, drag and keyboard behaviour as a grid tile, so the
 * grid can swap one for the other without anything else changing.
 */
export function MediaListItem({
  item,
  gridIndex,
  tabIndex,
  onClick,
  onContextMenu,
  onDragStart,
}: {
  item: MediaCardItem;
  gridIndex: number;
  tabIndex: number;
  onClick: () => void;
  onContextMenu: (event: React.MouseEvent) => void;
  onDragStart?: (event: React.DragEvent) => void;
}) {
  const { setEngagement } = useCardShortcuts();
  const engage = (via: "focus" | "hover", on: boolean) =>
    setEngagement(
      {
        id: item.id,
        title: item.title,
        itemType: item.itemType,
        thumbnailFile: item.thumbnailFile,
        durationSeconds: item.durationSeconds,
      },
      via,
      on,
    );

  // The preview plays in the thumbnail after a short dwell, as a grid tile's
  // does, so sweeping the pointer down the list doesn't start a stream for
  // every row it crosses. Discreet mode keeps the still.
  const { discreet } = useAppearance();
  const [pointing, setPointing] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  useEffect(() => {
    if (!pointing) {
      setPreviewing(false);
      return;
    }
    const timer = window.setTimeout(() => setPreviewing(true), PREVIEW_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [pointing]);
  const showPreview = previewing && !discreet && item.itemType === "video";

  const duration = formatDuration(item.durationSeconds);
  const year = item.releaseDate?.slice(0, 4);
  const meta = [year, duration].filter(Boolean).join(" · ");

  return (
    <button
      type="button"
      tabIndex={tabIndex}
      data-grid-index={gridIndex}
      onClick={onClick}
      onContextMenu={onContextMenu}
      draggable={Boolean(onDragStart)}
      onDragStart={onDragStart}
      onMouseEnter={() => {
        engage("hover", true);
        setPointing(true);
      }}
      onMouseLeave={() => {
        engage("hover", false);
        setPointing(false);
      }}
      onFocus={() => engage("focus", true)}
      onBlur={() => engage("focus", false)}
      className="group relative flex w-full items-start gap-3.5 rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-4 focus-visible:ring-offset-background"
    >
      <div className="relative aspect-video w-[32%] max-w-52 shrink-0 overflow-hidden rounded-lg bg-secondary">
        <img
          src={thumbnailUrl(item)}
          alt=""
          loading="lazy"
          style={framingStyle(item)}
          className="sensitive absolute inset-0 size-full object-cover transition duration-500 group-hover:scale-105"
        />
        {showPreview && <PreviewClip itemId={item.id} />}
      </div>

      <div className="min-w-0 flex-1 space-y-1 pt-0.5">
        <p className="sensitive line-clamp-2 text-sm font-bold leading-snug text-foreground transition-colors group-hover:text-primary md:text-base">
          {item.title}
        </p>
        {meta && (
          <p className="text-[10px] font-medium uppercase tabular-nums tracking-[0.2em] text-muted-foreground">
            {meta}
          </p>
        )}
        {item.description && (
          <>
            <p className="sensitive line-clamp-2 text-xs leading-relaxed text-muted-foreground">
              {item.description}
            </p>
            {/* The whole description, in a tooltip under the card after a
                short dwell, so reading it never moves the grid. */}
            <span
              role="tooltip"
              className="sensitive pointer-events-none invisible absolute left-0 right-0 top-full z-30 mt-2 block max-h-72 overflow-hidden rounded-xl border border-border bg-card/95 p-3.5 text-xs leading-relaxed text-foreground/90 opacity-0 shadow-2xl backdrop-blur-xl transition duration-200 group-hover:visible group-hover:opacity-100 group-hover:delay-700 group-focus-visible:visible group-focus-visible:delay-700 group-focus-visible:opacity-100"
            >
              {item.description}
            </span>
          </>
        )}
      </div>
    </button>
  );
}
