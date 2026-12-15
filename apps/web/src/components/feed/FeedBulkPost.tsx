// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useRef } from "react";
import { Link } from "@tanstack/react-router";
import { Building2, ChevronDown } from "lucide-react";
import type { FeedItem } from "@/lib/followingApi";
import { thumbnailUrl } from "@/lib/mediaItemApi";
import { formatDuration, cn } from "@/lib/utils";
import type { PostHandle } from "./FeedPost";

/**
 * A studio's bulk upload as one post: who and how many, then the videos as
 * a row to swipe through. Each opens the player; "Show all" unfolds them
 * into ordinary posts where this one is.
 */
export function FeedBulkPost({
  id,
  studio,
  items,
  isNew,
  selected,
  onOpen,
  onExpand,
  onFilter,
  register,
}: {
  /** The id the feed's keys know this post by: its first video's. */
  id: number;
  studio: { id: number; name: string };
  items: FeedItem[];
  isNew: boolean;
  selected: boolean;
  onOpen: (item: FeedItem) => void;
  onExpand: () => void;
  onFilter: () => void;
  register: (id: number, handle: PostHandle | null) => void;
}) {
  const article = useRef<HTMLElement>(null);
  const first = items[0];
  const handle = useRef<PostHandle>({ like: () => {}, play: () => {}, node: null });
  useEffect(() => {
    handle.current.play = () => onOpen(first);
  });
  useEffect(() => {
    handle.current.node = article.current;
    register(id, handle.current);
    return () => register(id, null);
  }, [id, register]);

  return (
    <article
      ref={article}
      className={cn(
        "overflow-hidden border-y border-border bg-card sm:rounded-xl sm:border",
        selected && "ring-2 ring-primary/70",
      )}
    >
      <header className="flex items-center gap-3 px-3 py-2.5">
        <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-secondary ring-2 ring-sky-500/60 ring-offset-2 ring-offset-card">
          <Building2 className="size-4 text-muted-foreground" />
        </div>
        <p className="sensitive min-w-0 flex-1 truncate text-sm leading-tight">
          <Link
            to="/studio/$studioId"
            params={{ studioId: String(studio.id) }}
            className="font-semibold hover:underline"
          >
            {studio.name}
          </Link>
          <span className="text-muted-foreground"> added {items.length} videos</span>
        </p>
        {isNew && (
          <span className="shrink-0 rounded-full bg-sky-500/15 px-2 py-0.5 text-[11px] font-semibold text-sky-400">
            New
          </span>
        )}
      </header>

      <div className="scrollbar-hide flex snap-x snap-mandatory scroll-px-3 gap-2.5 overflow-x-auto px-3 pb-1">
        {items.map((item) => {
          const duration = formatDuration(item.durationSeconds);
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onOpen(item)}
              aria-label={`Play ${item.title}`}
              className="group w-[72%] shrink-0 snap-start text-left sm:w-64"
            >
              <span className="relative block aspect-video overflow-hidden rounded-lg bg-black">
                <img
                  src={thumbnailUrl(item)}
                  alt=""
                  loading="lazy"
                  className="sensitive absolute inset-0 size-full object-cover transition duration-500 group-hover:scale-105"
                />
                {duration && (
                  <span className="absolute bottom-1.5 right-1.5 rounded bg-black/70 px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-white">
                    {duration}
                  </span>
                )}
                {item.watched && (
                  <span className="absolute left-1.5 top-1.5 rounded bg-black/70 px-1.5 py-0.5 text-[11px] font-medium text-white">
                    Watched
                  </span>
                )}
              </span>
              <span className="sensitive mt-1.5 line-clamp-2 block text-sm font-semibold leading-snug group-hover:text-primary">
                {item.title}
              </span>
            </button>
          );
        })}
      </div>

      <div className="flex items-center justify-between gap-3 px-3 pb-3 pt-2 text-sm">
        <button
          type="button"
          onClick={onFilter}
          className="text-muted-foreground transition-colors hover:text-foreground"
        >
          Because you follow <span className="sensitive font-semibold text-foreground">{studio.name}</span>
        </button>
        <button
          type="button"
          onClick={onExpand}
          className="flex shrink-0 items-center gap-1 font-semibold text-primary hover:underline"
        >
          Show all
          <ChevronDown className="size-4" />
        </button>
      </div>
    </article>
  );
}
