// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowRight, Play } from "lucide-react";
import { PreviewClip } from "../PreviewClip";
import { useAppearance, useLightTheme } from "@/lib/appearance";
import { PerformerCard } from "../PerformerCard";
import { fetchCategories } from "@/lib/categoryApi";
import { IMAGE_EPOCH, thumbnailUrl } from "@/lib/mediaItemApi";
import {
  circleStyle,
  fetchLatestVideos,
  performerPortraitUrl,
  type PerformerSummary,
  type SharedVideo,
} from "@/lib/performerApi";
import { qk } from "@/lib/queryKeys";
import { PageRibbon } from "../PageRibbon";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { cn, formatDuration } from "@/lib/utils";

/*
 * The home page's library, cast and studios scenes:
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
        <Kicker>Your filthiest secrets</Kicker>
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
                className="group relative block aspect-[2/3] overflow-hidden rounded-sm bg-secondary shadow-[0_24px_50px_-18px_rgba(0,0,0,0.9)] ring-1 ring-foreground/10 transition-shadow duration-500 hover:shadow-[0_40px_80px_-20px_rgba(0,0,0,0.95)] hover:ring-primary/60"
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


/** How many performers take a turn in the spotlight. */
const CAST_SIZE = 6;
/** The light page's row of tiles: enough to scroll through. */
const CAST_TILES = 12;

/**
 * The cast, one at a time: a performer's banner fills the scene, their name
 * huge on the left with their latest videos, and a row of faces underneath
 * picks who is in the spotlight. It changes only when you pick.
 */
export function CastScene({ onOpen }: { onOpen: (id: number, autoPlay: boolean) => void }) {
  const { data } = useQuery({
    queryKey: qk.performers.all,
    queryFn: async () => {
      const res = await fetch("/api/performers");
      if (!res.ok) throw new Error(`Request failed: ${res.status}`);
      return (await res.json()) as { performers: PerformerSummary[] };
    },
  });
  const ranked = [...(data?.performers ?? [])]
    .filter(
      (performer) =>
        performer.videoCount > 0 &&
        (performer.hasImage || performer.hasBanner || performer.representativeItemId != null),
    )
    // Who you follow first, then favourites, then by how much is theirs.
    .sort(
      (a, b) =>
        Number(b.isFollowed ?? false) - Number(a.isFollowed ?? false) ||
        Number(b.isFavorite) - Number(a.isFavorite) ||
        b.videoCount - a.videoCount,
    );
  // On a light page the cast is a row of performer tiles rather than one
  // star at a time over a darkened scene, so it can show more of them.
  const light = useLightTheme();
  const navigate = useNavigate();
  const cast = ranked.slice(0, light ? CAST_TILES : CAST_SIZE);
  const [index, setIndex] = useState(0);
  // The video in the strip whose title and description show beneath it, and
  // which plays behind the whole scene.
  const [pickedVideo, setPickedVideo] = useState<number | null>(null);
  const { hoverPreview, discreet } = useAppearance();
  // Not on a phone: a full-screen video behind the scene is the kind of
  // thing that ran Safari on an iPhone out of memory.
  const touch = useMediaQuery("(hover: none)");
  const playing = hoverPreview && !discreet && !touch;

  const current = cast.length ? cast[index % cast.length] : null;
  const { data: latest } = useQuery({
    queryKey: qk.performers.latestVideos(current?.name ?? ""),
    queryFn: () => fetchLatestVideos(current!.name),
    enabled: current !== null && !light,
    staleTime: 60_000,
  });

  if (cast.length < 2 || !current) return null;

  if (light) {
    return (
      <section className="space-y-6 py-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-2xl space-y-3">
            <Kicker>The bodies that own you</Kicker>
            <p className="text-2xl font-black leading-tight tracking-tight md:text-3xl">
              Every curve a confession. <span className="text-primary">Every glance a dare.</span>
            </p>
          </div>
          <Link
            to="/performers"
            className="flex items-center gap-2 rounded-full px-5 py-2.5 text-sm font-semibold text-foreground/90 ring-1 ring-border transition-colors hover:bg-foreground/5"
          >
            Everyone
            <ArrowRight className="size-4" />
          </Link>
        </div>
        <div className="scrollbar-hide -mx-4 flex gap-5 overflow-x-auto px-4 pb-4 pt-1 md:-mx-6 md:px-6">
          {cast.map((performer) => (
            <PerformerCard
              key={performer.id}
              performer={performer}
              mono
              onClick={() =>
                void navigate({ to: "/performer/$performerId", params: { performerId: String(performer.id) } })
              }
            />
          ))}
        </div>
      </section>
    );
  }
  const star = current;
  const videos = (
    (latest ?? []) as (SharedVideo & { description?: string | null; durationSeconds?: number | null })[]
  ).slice(0, 4);
  // Falls back to the first when the pick belongs to someone no longer shown.
  const selected = videos.find((video) => video.id === pickedVideo) ?? videos[0];

  return (
    <section className="keep-dark relative -mx-4 overflow-hidden bg-background text-foreground md:-mx-6">
      {/* Behind the whole scene, one of their videos playing: the one picked
          in the strip below, or their latest. Its still holds the place until
          the clip starts, and stands in for it where clips don't play. */}
      {selected && (
        <div key={`scene-${selected.id}`} className="animate-fade-in pointer-events-none absolute inset-0">
          {/* Anchored to the top: a wide frame cropped to this scene shows
              its top rather than its middle. */}
          <img
            src={thumbnailUrl(selected, "large")}
            alt=""
            className="sensitive absolute inset-0 size-full object-cover object-top"
          />
          {playing && <PreviewClip itemId={selected.id} className="object-top" />}
        </div>
      )}
      {/* Dark where the words are, on the left, opening up to the right so
          the video shows through there; and soft into the page above and
          below rather than ending on a hard edge. */}
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-black/95 via-black/80 to-black/35" />
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-background via-transparent to-background" />

      {/* The section's own words, which stay put while the spotlight moves. */}
      <div className="relative max-w-2xl space-y-3 px-6 pt-14 md:px-14 md:pt-16">
        <Kicker>The bodies that own you</Kicker>
        <p className="text-2xl font-black leading-tight tracking-tight md:text-3xl">
          Every curve a confession. <span className="text-primary">Every glance a dare.</span>
        </p>
        <p className="text-muted-foreground">
          The bodies you can’t shake and the faces that keep you up at night. Pick one. Lose
          yourself.
        </p>
      </div>

      <div
        key={`words-${star.id}`}
        className="animate-fade-in relative max-w-2xl space-y-5 px-6 pb-6 pt-8 md:px-14 md:pt-10"
      >
        <div className="space-y-3 [container-type:inline-size]">
          {/* The whole name on one line, scaled down to fit when it's long:
              about 0.6em a letter in this weight, against the column's width. */}
          <h2
            className="sensitive whitespace-nowrap font-black leading-[0.95] tracking-tighter"
            style={{ fontSize: `min(6rem, 13vw, calc(100cqw / ${Math.max(star.name.length, 1) * 0.6}))` }}
          >
            {star.name}
          </h2>
          <p className="text-lg text-muted-foreground">
            {star.videoCount} {star.videoCount === 1 ? "video" : "videos"} in your library
          </p>
        </div>

        {/* Their latest, to watch straight from here. */}
        {/* Always four slots, so a performer with fewer videos doesn't
            change the scene's height as the spotlight moves on. */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {videos.map((video) => (
            <button
              key={video.id}
              type="button"
              onClick={() => onOpen(video.id, true)}
              onMouseEnter={() => setPickedVideo(video.id)}
              onFocus={() => setPickedVideo(video.id)}
              aria-label={`Play ${video.title}`}
              className={cn(
                "group relative aspect-video overflow-hidden rounded-sm bg-secondary shadow-lg shadow-black/50 ring-2 transition",
                selected?.id === video.id ? "ring-primary" : "ring-transparent",
              )}
            >
              <img
                src={thumbnailUrl(video)}
                alt=""
                loading="lazy"
                className="sensitive size-full object-cover transition-transform duration-500 group-hover:scale-110"
              />
              <span className="absolute inset-0 flex items-center justify-center bg-black/0 opacity-0 transition group-hover:bg-black/40 group-hover:opacity-100">
                <Play className="size-5 fill-white text-white" />
              </span>
            </button>
          ))}
          {Array.from({ length: Math.max(0, 4 - videos.length) }, (_, slot) => (
            <div key={`empty-${slot}`} aria-hidden className="aspect-video" />
          ))}
        </div>
        {/* Room for the title and two lines, whatever the video has. */}
        <div className="min-h-[4.75rem] max-w-xl">
          {selected && (
            <div key={selected.id} className="animate-fade-in space-y-1">
              <p className="sensitive truncate text-base font-bold leading-snug">
                {selected.title}
                {formatDuration(selected.durationSeconds ?? null) && (
                  <span className="ml-2 text-sm font-normal tabular-nums text-muted-foreground">
                    {formatDuration(selected.durationSeconds ?? null)}
                  </span>
                )}
              </p>
              {selected.description ? (
                <p className="sensitive line-clamp-2 text-sm leading-relaxed text-muted-foreground">
                  {selected.description}
                </p>
              ) : (
                <p className="text-sm italic text-muted-foreground/60">No description yet.</p>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Link
            to="/performer/$performerId"
            params={{ performerId: String(star.id) }}
            className="flex items-center gap-2 rounded-full bg-white px-6 py-2.5 text-sm font-bold text-black transition-transform hover:scale-[1.04]"
          >
            See their page
            <ArrowRight className="size-4" />
          </Link>
          <Link
            to="/performers"
            className="flex items-center gap-2 rounded-full px-5 py-2.5 text-sm font-semibold text-foreground/90 ring-1 ring-border transition-colors hover:bg-white/10"
          >
            Everyone
          </Link>
        </div>
      </div>

      {/* The faces: who else is in the cast, and a way to pick them. */}
      <div className="relative flex gap-5 overflow-x-auto px-6 pb-10 pt-4 scrollbar-hide md:px-14 md:pb-12">
        {cast.map((performer, position) => {
          const src = performerPortraitUrl(performer);
          const active = position === index % cast.length;
          return (
            <button
              key={performer.id}
              type="button"
              onClick={() => setIndex(position)}
              aria-label={`Show ${performer.name}`}
              aria-pressed={active}
              title={performer.name}
              className={cn(
                "size-12 shrink-0 overflow-hidden rounded-full bg-secondary ring-2 transition-all duration-300 md:size-16",
                active ? "scale-110 ring-primary" : "opacity-50 ring-transparent hover:opacity-100",
              )}
            >
              {src && (
                <img
                  src={src}
                  alt=""
                  loading="lazy"
                  // The round crop's own framing, position and zoom, as set on
                  // their profile — the same as every other round portrait.
                  style={circleStyle(performer)}
                  className="sensitive size-full object-cover"
                />
              )}
            </button>
          );
        })}
      </div>
    </section>
  );
}
