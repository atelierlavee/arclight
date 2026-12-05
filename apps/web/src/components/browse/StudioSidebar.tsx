// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { fetchStudios } from "@/lib/studioApi";
import { fetchTags } from "@/lib/tagApi";
import { qk } from "@/lib/queryKeys";
import { cn } from "@/lib/utils";

/** How many studios show before "Show all studios". */
const SHORT_LIST = 6;

/**
 * The library's studios down the side of the grid, busiest first, each with
 * its video count. Picking one narrows the grid to it through the same
 * `studio` search param the rest of the app uses; picking it again clears it.
 */
export function StudioSidebar({
  selected,
  onSelect,
}: {
  /** The studio the grid is narrowed to, or null. */
  selected: string | null;
  /** Called with a studio's name, or null to clear. */
  onSelect: (studio: string | null) => void;
}) {
  const { data } = useQuery({ queryKey: qk.studios.all, queryFn: fetchStudios });
  const [expanded, setExpanded] = useState(false);

  const studios = [...(data?.studios ?? [])]
    .filter((studio) => studio.videoCount > 0)
    .sort((a, b) => b.videoCount - a.videoCount || a.name.localeCompare(b.name));
  if (studios.length === 0) return null;

  // The selected studio stays in the short list even when it is further down,
  // so the one in force is never hidden behind "Show all".
  const shown = expanded
    ? studios
    : studios.filter(
        (studio, index) => index < SHORT_LIST || studio.name === selected,
      );

  return (
    <nav aria-label="Studios" className="space-y-4 pb-6">
      <div className="flex items-baseline justify-between">
        <p className="text-xs font-semibold uppercase tracking-[0.3em] text-primary">
          Studios
        </p>
        {selected && (
          <button
            type="button"
            onClick={() => onSelect(null)}
            className="text-xs text-muted-foreground transition-colors hover:text-foreground"
          >
            Clear
          </button>
        )}
      </div>

      <ul className="space-y-0.5">
        {shown.map((studio) => {
          const active = studio.name === selected;
          return (
            <li key={studio.id}>
              <button
                type="button"
                onClick={() => onSelect(active ? null : studio.name)}
                aria-pressed={active}
                className={cn(
                  "group flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-sm font-semibold transition-colors",
                  active
                    ? "bg-primary/10 text-primary"
                    : "text-foreground/85 hover:bg-foreground/[0.05] hover:text-foreground",
                )}
              >
                <span className="truncate">{studio.name}</span>
                <span
                  className={cn(
                    "shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums transition-colors",
                    active
                      ? "bg-primary text-primary-foreground"
                      : "bg-foreground/[0.07] text-muted-foreground group-hover:text-foreground",
                  )}
                >
                  {studio.videoCount.toLocaleString()}
                </span>
              </button>
            </li>
          );
        })}
      </ul>

      {studios.length > SHORT_LIST && (
        <button
          type="button"
          onClick={() => setExpanded((open) => !open)}
          className="mx-3 rounded-full px-4 py-1.5 text-sm font-semibold text-primary ring-1 ring-primary/40 transition-colors hover:bg-primary/10"
        >
          {expanded ? "Show fewer" : `Show all ${studios.length} studios`}
        </button>
      )}
    </nav>
  );
}

/** The line between the sidebar's sections. */
export function SidebarSeparator() {
  return (
    <div
      aria-hidden
      className="h-px bg-gradient-to-r from-foreground/15 via-foreground/10 to-transparent"
    />
  );
}

/** How many tags show before "Show all tags". */
const SHORT_TAGS = 4;

/**
 * The most-used tags as pills under the studios. Picking one narrows the
 * grid through the `tag` search param; picking it again clears it.
 */
export function TagSidebar({
  selected,
  onSelect,
}: {
  selected: string | null;
  onSelect: (tag: string | null) => void;
}) {
  const { data } = useQuery({ queryKey: qk.tags, queryFn: fetchTags });
  const [expanded, setExpanded] = useState(false);

  const tags = [...(data?.tags ?? [])]
    .filter((tag) => tag.itemCount > 0)
    .sort((a, b) => b.itemCount - a.itemCount || a.name.localeCompare(b.name));
  if (tags.length === 0) return null;

  const shown = expanded
    ? tags
    : tags.filter((tag, index) => index < SHORT_TAGS || tag.name === selected);

  return (
    <nav aria-label="Moods" className="space-y-4 py-6">
      <p className="text-xs font-semibold uppercase tracking-[0.3em] text-primary">Moods</p>
      <div className="flex flex-wrap gap-2">
        {shown.map((tag) => {
          const active = tag.name === selected;
          return (
            <button
              key={tag.id}
              type="button"
              onClick={() => onSelect(active ? null : tag.name)}
              aria-pressed={active}
              className={cn(
                "rounded-full px-3.5 py-1.5 text-sm transition-colors",
                active
                  ? "bg-primary text-primary-foreground"
                  : "bg-foreground/[0.07] text-foreground/85 hover:bg-foreground/[0.12] hover:text-foreground",
              )}
            >
              {tag.name}
            </button>
          );
        })}
      </div>
      {tags.length > SHORT_TAGS && (
        <button
          type="button"
          onClick={() => setExpanded((open) => !open)}
          className="rounded-full px-4 py-1.5 text-sm font-semibold text-primary ring-1 ring-primary/40 transition-colors hover:bg-primary/10"
        >
          {expanded ? "Show fewer moods" : "Show all moods"}
        </button>
      )}
    </nav>
  );
}

/**
 * The filter you reach for most, on the panel itself: everything, only what
 * you haven't seen, or only what you have. Writes the same `watched` filter
 * as the filter menu, so the two always agree.
 */
export function WatchedSidebar({
  value,
  onChange,
}: {
  /** undefined is everything; false unwatched only; true watched only. */
  value: boolean | undefined;
  onChange: (next: boolean | undefined) => void;
}) {
  const options: { label: string; value: boolean | undefined }[] = [
    { label: "All", value: undefined },
    { label: "Unwatched", value: false },
    { label: "Watched", value: true },
  ];
  return (
    <section aria-label="Watched" className="space-y-3 pb-6">
      <p className="text-xs font-semibold uppercase tracking-[0.3em] text-primary">Watched</p>
      <div className="grid grid-cols-3 gap-1.5">
        {options.map((option) => {
          const active = value === option.value;
          return (
            <button
              key={option.label}
              type="button"
              onClick={() => onChange(option.value)}
              aria-pressed={active}
              className={cn(
                "rounded-lg py-2 text-xs font-semibold transition-colors",
                active
                  ? "bg-primary/10 text-primary ring-1 ring-primary/50"
                  : "bg-foreground/[0.05] text-muted-foreground hover:bg-foreground/[0.09] hover:text-foreground",
              )}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    </section>
  );
}
