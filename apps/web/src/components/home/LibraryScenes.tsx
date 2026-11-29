// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { PreviewClip } from "../PreviewClip";
import { useAppearance } from "@/lib/appearance";
import { fetchCategories } from "@/lib/categoryApi";
import { IMAGE_EPOCH, thumbnailUrl } from "@/lib/mediaItemApi";
import { qk } from "@/lib/queryKeys";
import { PageRibbon } from "../PageRibbon";
import { fetchStudios, randomStudioFrame, studioFrameUrl, type StudioSummary } from "@/lib/studioApi";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { cn } from "@/lib/utils";

/*
 * The home page's library and studios scenes:
 * big type, one image at a time, edge to edge, cancelling the page's gutters.
 */

function Kicker({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-center gap-3 text-xs font-semibold uppercase tracking-[0.3em] text-primary">
      <span className="h-px w-8 bg-primary/60" />
      {children}
    </p>
  );
}

/** Each poster's resting tilt and drop, so the wall looks hung by hand. */
const POSTER_TILT = [
  { rotate: -6, y: 10 },
  { rotate: 3, y: -8 },
  { rotate: -2.5, y: 14 },
  { rotate: 5, y: -4 },
];

/**
 * The library's categories as movie posters on a wall: tall frames side by
 * side, tilted and overlapping a little as if pinned up by hand. Hovering
 * one straightens it and lifts it forward; a click opens Browse there.
 * Empty categories keep their poster, greyed, so the library's shape is clear.
 */
export function LibraryScene() {
  const { data } = useQuery({ queryKey: qk.categories, queryFn: fetchCategories });
  const categories = data?.categories ?? [];
  if (categories.length < 2) return null;

  const coverOf = (index: number) => {
    const category = categories[index];
    if (category.cover) return `${category.cover}&e=${IMAGE_EPOCH}`;
    return category.representativeItemId != null ? thumbnailUrl({ id: category.representativeItemId }) : null;
  };

  return (
    <section className="relative isolate -mx-4 overflow-hidden px-6 pb-16 pt-4 md:-mx-6 md:px-14 md:pb-24 md:pt-6">
      <PageRibbon />

      <div className="mb-10 flex justify-center md:mb-12">
        <Kicker>In the library</Kicker>
      </div>

      <ul className="grid grid-cols-2 justify-items-center gap-6 sm:flex sm:justify-center sm:gap-0">
        {categories.map((category, index) => {
          const tilt = POSTER_TILT[index % POSTER_TILT.length];
          const empty = category.total === 0;
          const cover = coverOf(index);
          return (
            <li
              key={category.slug}
              // The tilt lives in custom properties so hover can override it
              // from CSS alone: transform-only, so it stays smooth.
              style={{ "--tilt": `${tilt.rotate}deg`, "--drop": `${tilt.y}px` } as React.CSSProperties}
              className="relative z-0 w-full max-w-[15rem] transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] [transform:rotate(var(--tilt))_translateY(var(--drop))] will-change-transform hover:z-10 hover:[transform:rotate(0deg)_translateY(-18px)_scale(1.06)] sm:w-[min(22vw,15rem)] sm:[&:not(:first-child)]:-ml-6"
            >
              <Link
                to="/browse"
                search={{ kind: category.slug }}
                className="group relative block aspect-[2/3] overflow-hidden rounded-sm bg-secondary shadow-[0_24px_50px_-18px_rgba(0,0,0,0.9)] ring-1 ring-white/10 transition-shadow duration-500 hover:shadow-[0_40px_80px_-20px_rgba(0,0,0,0.95)] hover:ring-primary/60"
              >
                {cover && (
                  <img
                    src={cover}
                    alt=""
                    loading="lazy"
                    style={{
                      objectPosition: `${category.coverPositionX}% ${category.coverPositionY}%`,
                      transform: `scale(${category.coverScale / 100})`,
                      transformOrigin: `${category.coverPositionX}% ${category.coverPositionY}%`,
                    }}
                    className={cn(
                      // Black and white at rest; colour comes up on hover.
                      "sensitive absolute inset-0 size-full object-cover grayscale transition-[filter] duration-500 group-hover:grayscale-0",
                    )}
                  />
                )}
                <span className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/10 to-black/40" />
                {/* Poster furniture: the count up top, the title below. */}
                <span className="absolute inset-x-0 top-0 p-4 text-center font-mono text-[10px] uppercase tracking-[0.3em] text-white/70">
                  {empty ? "Coming soon" : `${category.total.toLocaleString()} titles`}
                </span>
                <span className="absolute inset-x-0 bottom-0 p-4 text-center md:p-5">
                  <span className="block text-base font-semibold uppercase leading-none tracking-[0.3em] text-white md:text-lg">
                    {category.label}
                  </span>
                  <span className="mx-auto mt-3 block h-px w-10 bg-primary transition-all duration-500 group-hover:w-20" />
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}


/** How many studios get a channel on the wall. */
const CHANNELS = 16;

/** Scanlines over a screen: fine dark lines, as on a monitor. */
const SCANLINES =
  "repeating-linear-gradient(to bottom, rgba(0,0,0,0.28) 0px, rgba(0,0,0,0.28) 1px, transparent 1px, transparent 3px)";

/**
 * The studios as a broadcast control room: a wall of small screens, one per
 * studio, each showing a still with its channel number, and a main monitor
 * playing whichever channel is selected. Hovering a screen switches the main
 * monitor to it. Only the main monitor plays, so the wall stays light.
 */
export function StudiosScene() {
  const { hoverPreview, discreet, motion } = useAppearance();
  const osReducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const previews = hoverPreview && !discreet;
  const { data } = useQuery({ queryKey: qk.studios.all, queryFn: fetchStudios });
  const channels = [...(data?.studios ?? [])]
    .filter(
      (studio) =>
        studio.videoCount > 0 && (studio.frameItemIds.length > 0 || studio.representativeItemId != null),
    )
    .sort(
      (a, b) => Number(b.isFollowed ?? false) - Number(a.isFollowed ?? false) || b.videoCount - a.videoCount,
    )
    .slice(0, CHANNELS);
  const [tunedId, setTunedId] = useState<number | null>(null);
  // A random still per studio, picked once per visit.
  const [covers] = useState(() => new Map<number, number | null>());
  const coverOf = (studio: StudioSummary) => {
    if (!covers.has(studio.id)) covers.set(studio.id, randomStudioFrame(studio));
    return covers.get(studio.id) ?? null;
  };
  if (channels.length < 2) return null;

  const tunedIndex = Math.max(
    0,
    channels.findIndex((studio) => studio.id === tunedId),
  );
  const tuned = channels[tunedIndex];
  const tunedCover = coverOf(tuned);
  // Rolls only when there are enough channels to fill a column, and motion is welcome.
  const rolling = motion === "full" && !osReducedMotion && channels.length >= 6;
  const channelNumber = (index: number) => `CH ${String(index + 1).padStart(2, "0")}`;

  return (
    <section className="relative isolate -mx-4 overflow-hidden px-6 py-14 md:-mx-6 md:px-14 md:py-16">
      <PageRibbon />
      <div className="mb-8 flex items-center gap-8">
        <div className="relative z-10 shrink-0 space-y-3">
          <Kicker>The studios</Kicker>
          <p className="max-w-2xl text-2xl font-black leading-tight tracking-tight md:text-3xl">
            Irresistible women. <span className="text-primary">Untamed fantasies.</span>
          </p>
          <p className="max-w-2xl text-muted-foreground">
            Discover the studios creating seductive performances, breathtaking beauty, and fantasies worth
            exploring.
          </p>
          <Link
            to="/studios"
            className="flex w-fit items-center gap-2 pt-1 text-sm font-bold text-muted-foreground transition-colors hover:text-foreground"
          >
            All studios
            <ArrowRight className="size-4" />
          </Link>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-[3fr_2fr]">
        {/* The main monitor: the tuned channel, playing. */}
        {/* The monitor sets the row's height; the wall beside it fills that. */}
        <div className="rounded-xl bg-[#0b0b0d] p-2 shadow-[0_40px_80px_-20px_rgba(0,0,0,0.9)] ring-1 ring-white/10">
          <div className="relative aspect-video overflow-hidden rounded-lg bg-black">
            {tunedCover != null && (
              <img
                key={`still-${tuned.id}`}
                src={studioFrameUrl(tuned, tunedCover)}
                alt=""
                className="sensitive animate-fade-in absolute inset-0 size-full object-cover"
              />
            )}
            {previews && tunedCover != null && <PreviewClip key={`clip-${tuned.id}`} itemId={tunedCover} />}
            <div className="pointer-events-none absolute inset-0" style={{ backgroundImage: SCANLINES }} />
            <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_55%,rgba(0,0,0,0.6)_100%)]" />

            <span className="absolute left-4 top-4 flex items-center gap-1.5 rounded-sm bg-red-600 px-2 py-0.5 text-[11px] font-black uppercase tracking-widest text-white">
              <span className="size-1.5 animate-pulse rounded-full bg-white" />
              Live
            </span>
            <span className="absolute right-4 top-4 font-mono text-sm font-bold tracking-widest text-white/80">
              {channelNumber(tunedIndex)}
            </span>

            <div
              key={`caption-${tuned.id}`}
              className="animate-fade-in absolute inset-x-0 bottom-0 flex flex-wrap items-end justify-between gap-3 bg-gradient-to-t from-black/85 to-transparent p-5 md:p-6"
            >
              <div>
                <p className="text-3xl font-black uppercase tracking-tight text-white md:text-5xl">
                  {tuned.name}
                </p>
                <p className="mt-1 text-sm text-white/70">
                  {tuned.videoCount} {tuned.videoCount === 1 ? "video" : "videos"}
                </p>
              </div>
              <Link
                to="/studio/$studioId"
                params={{ studioId: String(tuned.id) }}
                className="flex items-center gap-2 rounded-full bg-white px-5 py-2 text-sm font-bold text-black transition-transform hover:scale-[1.04]"
              >
                Open studio
                <ArrowRight className="size-4" />
              </Link>
            </div>
          </div>
        </div>

        {/* The wall of channels: two columns rolling in opposite directions,
            left down and right up, inside a window exactly the monitor's
            height. Each column is drawn twice, so moving by half its height
            loops without a seam. Hovering a column holds that column still. */}
        <div className="relative h-[420px] overflow-hidden [mask-image:linear-gradient(to_bottom,transparent,black_8%,black_92%,transparent)] lg:h-auto">
          <div
            className={cn(
              "grid grid-cols-2 gap-3",
              rolling ? "absolute inset-0" : "h-full overflow-y-auto scrollbar-hide",
            )}
          >
            {[0, 1].map((column) => {
              const list = channels
                .map((studio, index) => ({ studio, index }))
                .filter((_, position) => position % 2 === column);
              const track = (copy: number) =>
                list.map(({ studio, index }) => (
                  <ChannelTile
                    key={`${copy}:${studio.id}`}
                    studio={studio}
                    cover={coverOf(studio)}
                    number={channelNumber(index)}
                    active={studio.id === tuned.id}
                    copy={copy > 0}
                    onTune={() => setTunedId(studio.id)}
                  />
                ));
              return (
                <div key={column} className="min-w-0">
                  <div
                    className={cn(rolling && (column === 0 ? "animate-roll-down" : "animate-roll-up"))}
                    style={{ "--roll-duration": `${list.length * 5}s` } as React.CSSProperties}
                  >
                    {track(0)}
                    {rolling && track(1)}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}

/**
 * One screen on the control room's wall: a still with scanlines, its name and
 * channel number. Spacing is padding below each tile rather than a gap, so a
 * column drawn twice is exactly twice as tall and its loop has no seam.
 */
function ChannelTile({
  studio,
  cover,
  number,
  active,
  copy,
  onTune,
}: {
  studio: StudioSummary;
  cover: number | null;
  number: string;
  active: boolean;
  copy: boolean;
  onTune: () => void;
}) {
  return (
    <div className="pb-3" aria-hidden={copy || undefined}>
      <Link
        to="/studio/$studioId"
        params={{ studioId: String(studio.id) }}
        tabIndex={copy ? -1 : undefined}
        onMouseEnter={onTune}
        onFocus={onTune}
        className={cn(
          "group block rounded-lg bg-[#0b0b0d] p-1.5 ring-1 transition-all duration-200",
          active ? "ring-primary" : "ring-white/10 hover:ring-white/30",
        )}
      >
        <span className="relative block aspect-video overflow-hidden rounded-md bg-black">
          {cover != null && (
            <img
              src={studioFrameUrl(studio, cover)}
              alt=""
              loading="lazy"
              className={cn(
                "sensitive size-full object-cover transition-all duration-300",
                active ? "brightness-100" : "brightness-50 saturate-50 group-hover:brightness-90",
              )}
            />
          )}
          <span className="pointer-events-none absolute inset-0" style={{ backgroundImage: SCANLINES }} />
          {active && (
            <span className="absolute right-1.5 top-1.5 size-2 rounded-full bg-red-500 shadow-[0_0_6px_#ef4444]" />
          )}
        </span>
        <span className="flex items-baseline justify-between gap-2 px-1 pb-0.5 pt-1.5">
          <span
            className={cn(
              "truncate text-xs font-bold uppercase tracking-wide",
              active ? "text-primary" : "text-foreground/70",
            )}
          >
            {studio.name}
          </span>
          <span className="shrink-0 font-mono text-[10px] text-muted-foreground">{number}</span>
        </span>
      </Link>
    </div>
  );
}
