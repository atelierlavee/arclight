// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useLayoutEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Play, Shuffle } from "lucide-react";
import type { MediaCardItem } from "../MediaCard";
import { PerformerAvatar } from "../PerformerAvatar";
import { PreviewClip } from "../PreviewClip";
import { backdropSize, framingStyle, thumbnailUrl } from "@/lib/mediaItemApi";
import { qk } from "@/lib/queryKeys";
import { cn, formatDuration } from "@/lib/utils";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { useAppearance } from "@/lib/appearance";
import { nightMoods, useNightShift } from "@/lib/nightShift";

type Open = (id: number, autoPlay: boolean) => void;

function Kicker({ label }: { label: string }) {
  return (
    <p className="flex items-center gap-3 text-xs font-semibold uppercase tracking-[0.3em] text-primary">
      <span className="h-px w-8 bg-primary/60" />
      {label}
    </p>
  );
}

/** How many moods to offer, and how many videos each deals beyond the big one. */
const MOODS = 8;
const MOOD_PICKS = 4;
/** Seconds each video holds the picture before the next takes over. */
const MOOD_CYCLE_SECONDS = 8;

const newSeed = () => Math.floor(Math.random() * 1_000_000);

/** A line under each mood, chosen by its name so a mood always says the same thing. */
const TAGLINES = [
  "Slow, close and dripping with heat.",
  "Turn the lights down. Turn it up.",
  "You know exactly why you’re here.",
  "No rush. No limits. No regrets.",
  "The kind of night you don’t tell anyone about.",
  "Bold, bare and impossible to look away from.",
  "Some hungers don’t wait.",
  "Soft hands. Hard to forget.",
  "Give in. You know you want to.",
  "Heat that lingers long after the lights come on.",
  "Tonight, go further than last time.",
  "Dangerously easy to lose a whole night in.",
];

/** Lines written for particular moods, by name in lower case. */
const MOOD_TAGLINES: Record<string, string> = {
  blowjob: "Dirty lips. Filthy fantasies.",
  missionary: "Classic position. No innocent intentions.",
  "doggy style": "Raw passion. Wild intentions.",
  "reverse cowgirl": "Take the reins. Ride wild.",
  facial: "Messy moments. Zero apologies.",
  "pussy licking": "Slow teasing. Wicked pleasure.",
  "brown hair": "Sweet looks. Naughty desires.",
  riding: "Take control. Ride hard.",
};

function taglineFor(name: string): string {
  const own =
    MOOD_TAGLINES[
      name
        .toLowerCase()
        .replace(/[-_\s]+/g, " ")
        .trim()
    ];
  if (own) return own;
  let hash = 0;
  for (const char of name.toLowerCase()) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return TAGLINES[hash % TAGLINES.length];
}

/**
 * "What's the mood tonight?" as one full-bleed feature. Your biggest tags are
 * the moods; the picked one's name is set huge over a video from it that
 * fills the width, and the moods run along the bottom of the picture to
 * switch. Four more from the mood sit at the side to swap in; shuffling or
 * switching deals five new ones.
 */
export function MoodPicker({
  tags,
  onOpen,
}: {
  tags: { id: number; name: string; itemCount?: number }[];
  onOpen: Open;
}) {
  // After midnight the darker moods lead (lib/nightShift.ts).
  const night = useNightShift();
  const moods = night
    ? nightMoods(tags, MOODS)
    : [...tags]
        .filter((tag) => (tag.itemCount ?? 0) > 0)
        .sort((a, b) => (b.itemCount ?? 0) - (a.itemCount ?? 0))
        .slice(0, MOODS);
  const [pickedId, setPickedId] = useState<number | null>(null);
  const [seed, setSeed] = useState(newSeed);
  const [featuredId, setFeaturedId] = useState<number | null>(null);
  const [failedClips, setFailedClips] = useState<ReadonlySet<number>>(() => new Set());
  // How far the playing preview has got, for the bar along the mood strip.
  const [clipProgress, setClipProgress] = useState({ id: 0, fraction: 0 });
  const [hovering, setHovering] = useState(false);
  const { hoverPreview, discreet } = useAppearance();
  const touch = useMediaQuery("(hover: none)");
  const previews = hoverPreview && !discreet && !touch;
  const mood = moods.find((tag) => tag.id === pickedId) ?? moods[0];
  const tabsRef = useRef<HTMLDivElement>(null);

  const { data, isFetching } = useQuery({
    queryKey: qk.mediaItems.mood(mood?.name ?? "", seed),
    queryFn: async () => {
      const params = new URLSearchParams({ type: "video", tag: mood!.name, sort: "random", seed: String(seed) });
      const res = await fetch(`/api/media-items?${params}`);
      if (!res.ok) throw new Error(`Request failed: ${res.status}`);
      return ((await res.json()) as { items: MediaCardItem[] }).items
        .filter((item) => item.itemType === "video")
        .slice(0, MOOD_PICKS + 1);
    },
    enabled: mood !== undefined,
    // The last hand stays up while the next is fetched, so the picture never
    // drops to nothing between moods.
    placeholderData: (previous) => previous,
  });
  const picks = data ?? [];

  if (moods.length < 3 || !mood) return null;

  const featured = picks.find((item) => item.id === featuredId) ?? picks[0];
  const featuredIndex = featured ? picks.indexOf(featured) : -1;
  // The picture plays its preview by itself, and the next video takes over
  // when it ends. One with no preview to play falls back on the timer.
  const clipping = previews && featured !== undefined && !failedClips.has(featured.id);
  // The next of the five, round and round; the progress bar's end calls it.
  const advance = () => {
    if (picks.length > 1) setFeaturedId(picks[(featuredIndex + 1) % picks.length].id);
  };

  function deal() {
    setSeed(newSeed());
    setFeaturedId(null);
  }

  function choose(id: number) {
    setPickedId(id);
    // A fresh deal every time, even for the mood already on.
    deal();
  }

  function onTabKey(event: React.KeyboardEvent) {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    const index = moods.findIndex((tag) => tag.id === mood!.id);
    const next = moods[(index + (event.key === "ArrowRight" ? 1 : -1) + moods.length) % moods.length];
    choose(next.id);
    tabsRef.current?.querySelector<HTMLElement>(`[data-mood="${next.id}"]`)?.focus();
  }

  const [lineFirst, ...lineRest] = taglineFor(mood.name).split(/(?<=\.)\s+/);
  const meta = featured ? [featured.studio, formatDuration(featured.durationSeconds)].filter(Boolean).join(" · ") : "";

  return (
    <section
      aria-label="Pick a mood"
      className="keep-dark relative isolate flex min-h-[560px] flex-col overflow-hidden bg-background text-foreground md:min-h-[78vh]"
      onMouseEnter={() => setHovering(true)}
      onMouseLeave={() => setHovering(false)}
    >
      {/* The picture: the featured video, edge to edge. The section is at
          least most of a screen tall and grows with what's in it, so the
          buttons and the fifth thumbnail are never cut off. */}
      {featured && (
        <div
          key={featured.id}
          className="absolute inset-0 -z-10 animate-fade-in"
          style={{ animationDuration: "600ms" }}
        >
          <img
            src={thumbnailUrl(featured, backdropSize())}
            alt=""
            style={framingStyle(featured)}
            className="sensitive animate-ken-burns absolute inset-0 size-full object-cover"
          />
          {clipping && (
            <PreviewClip
              itemId={featured.id}
              onEnded={advance}
              onProgress={(fraction) => setClipProgress({ id: featured.id, fraction })}
              onError={() => setFailedClips((failed) => new Set(failed).add(featured.id))}
            />
          )}
        </div>
      )}
      <div className="absolute inset-0 -z-10 bg-gradient-to-r from-black/85 via-black/45 to-black/10" />
      <div className="absolute inset-0 -z-10 bg-gradient-to-t from-black via-transparent to-black/40" />
      {/* The mood again, giant and outlined, sized so the whole word fits in
          the space left of the side thumbnails (a capital in this face is
          about 0.7em wide, so a long name gets smaller type), never under
          them. Sized off that space with container units, not the window. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-y-0 left-0 right-0 -z-10 overflow-hidden [container-type:inline-size] lg:right-[calc(11rem+6rem)] xl:right-[calc(13rem+6rem)]"
      >
        <span
          key={mood.id}
          className="sensitive animate-fade-in absolute inset-x-0 top-1/2 -translate-y-1/2 whitespace-nowrap text-center font-black uppercase leading-none tracking-tighter text-transparent [-webkit-text-stroke:1.5px_rgb(255_255_255/0.14)]"
          style={{
            animationDuration: "900ms",
            fontSize: `min(20cqw, ${(130 / Math.max(mood.name.length, 1)).toFixed(2)}cqw)`,
          }}
        >
          {mood.name}
        </span>
      </div>

      <div className="flex flex-1 items-end justify-between gap-10 px-6 pb-8 pt-20 md:px-14 md:pb-10">
        <div className="min-w-0 max-w-3xl">
          <Kicker label={night ? "It’s late. Pick your vice." : "What’s your poison?"} />
          {/* The mood's name is the outlined word behind the picture; this
              heading is for screen readers. */}
          <h2 className="sr-only">{mood.name}</h2>
          <p key={`line-${mood.id}`} className="animate-fade-up mt-4 text-base text-white/70 md:text-lg">
            {lineFirst}
            {lineRest.length > 0 && <span className="text-primary"> {lineRest.join(" ")}</span>}
          </p>

          {featured && (
            <div key={`feature-${featured.id}`} className="animate-fade-up mt-8 space-y-4">
              <div className="space-y-2.5">
                <p className="sensitive line-clamp-2 text-xl font-bold leading-snug text-white md:text-2xl">
                  {featured.title}
                </p>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-white/70">
                  {(featured.performers ?? []).length > 0 && (
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="flex -space-x-2">
                        {(featured.performers ?? []).slice(0, 3).map((performer) => (
                          <PerformerAvatar
                            key={performer.id}
                            name={performer.name}
                            src={`/api/performers/${performer.id}/image?kind=avatar`}
                            className="sensitive size-7 ring-2 ring-black"
                            fallbackClassName="text-[11px]"
                          />
                        ))}
                      </span>
                      <span className="sensitive truncate font-medium text-white/90">
                        {(featured.performers ?? [])
                          .slice(0, 3)
                          .map((performer) => performer.name)
                          .join(", ")}
                      </span>
                    </span>
                  )}
                  {meta && <span className="sensitive">{meta}</span>}
                </div>
              </div>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => onOpen(featured.id, true)}
                  className="flex items-center gap-2 rounded-full bg-white px-6 py-2.5 text-sm font-bold text-black transition-transform hover:scale-[1.03]"
                >
                  <Play className="size-4 fill-current" />
                  Play
                </button>
                <button
                  type="button"
                  onClick={() => onOpen(featured.id, false)}
                  className="rounded-full bg-white/15 px-5 py-2.5 text-sm font-semibold text-white ring-1 ring-white/25 backdrop-blur-md transition-colors hover:bg-white/25"
                >
                  Details
                </button>
              </div>
            </div>
          )}
        </div>

        {/* All five from the mood; the one in the picture is lit. */}
        {picks.length > 1 && (
          <div className="hidden w-44 shrink-0 space-y-2 lg:block xl:w-52">
            {picks.map((item, index) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setFeaturedId(item.id)}
                aria-label={`Show ${item.title}`}
                aria-current={item.id === featured?.id ? "true" : undefined}
                style={{ animationDelay: `${index * 60}ms` }}
                className={cn(
                  "animate-soft-pop group relative block aspect-video w-full overflow-hidden rounded-xl transition motion-reduce:animate-none",
                  item.id === featured?.id
                    ? "ring-2 ring-primary"
                    : "opacity-60 ring-1 ring-white/15 hover:opacity-100 hover:ring-white/50",
                )}
              >
                <img
                  src={thumbnailUrl(item, "medium")}
                  alt=""
                  loading="lazy"
                  style={framingStyle(item)}
                  className="sensitive absolute inset-0 size-full object-cover transition-transform duration-500 group-hover:scale-105"
                />
              </button>
            ))}
          </div>
        )}
      </div>

      {/* The moods along the bottom of the picture. The thin bar on its top
          edge is the cycle: when it fills, the next video takes the picture.
          It holds while you're over the section, and under reduced motion it
          doesn't run, so nothing changes on its own. */}
      <div className="relative flex items-center gap-4 border-t border-white/10 bg-black/30 px-6 backdrop-blur-md md:px-14">
        {/* While a preview plays, the bar follows the clip instead. */}
        {featured && clipping && (
          <span
            key={`clip-${featured.id}`}
            aria-hidden
            className="absolute inset-x-0 -top-px h-0.5 origin-left bg-primary transition-transform duration-300 ease-linear"
            style={{ transform: `scaleX(${clipProgress.id === featured.id ? clipProgress.fraction : 0})` }}
          />
        )}
        {featured && picks.length > 1 && !clipping && (
          <span
            key={`${seed}-${featured.id}`}
            aria-hidden
            onAnimationEnd={advance}
            className="absolute inset-x-0 -top-px h-0.5 origin-left bg-primary motion-reduce:hidden"
            style={{
              animation: `slideshow-progress ${MOOD_CYCLE_SECONDS}s linear forwards`,
              animationPlayState: hovering ? "paused" : "running",
            }}
          />
        )}
        {/* As wide as the shuffle button on the right, so the moods sit in
            the true middle. */}
        <span aria-hidden className="size-9 shrink-0" />
        {/* Centred; when they run wider than the strip, the auto margins
            fall to nothing and they scroll from the first. */}
        <div className="scrollbar-hide flex min-w-0 flex-1 overflow-x-auto">
          <div
            ref={tabsRef}
            role="tablist"
            aria-label="Moods"
            onKeyDown={onTabKey}
            className="mx-auto flex w-max gap-7"
          >
            {moods.map((tag) => {
              const active = tag.id === mood.id;
              return (
                <button
                  key={tag.id}
                  type="button"
                  role="tab"
                  data-mood={tag.id}
                  aria-selected={active}
                  tabIndex={active ? 0 : -1}
                  onClick={() => choose(tag.id)}
                  className={cn(
                    "sensitive relative flex shrink-0 items-baseline gap-1.5 whitespace-nowrap py-4 text-sm font-semibold capitalize transition-colors",
                    active ? "text-white" : "text-white/55 hover:text-white",
                  )}
                >
                  {tag.name}
                  <span className="text-[11px] tabular-nums text-white/45">{tag.itemCount}</span>
                  {active && <span aria-hidden className="absolute inset-x-0 bottom-0 h-0.5 bg-primary" />}
                </button>
              );
            })}
          </div>
        </div>
        <button
          type="button"
          onClick={deal}
          aria-label="Shuffle"
          title="Five more in this mood"
          className="flex size-9 shrink-0 items-center justify-center rounded-full text-white/75 transition-colors hover:bg-white/10 hover:text-white"
        >
          <Shuffle className={cn("size-4", isFetching && "animate-spin")} />
        </button>
      </div>
    </section>
  );
}

/** How many related videos branch off. */
const RELATED_SHOWN = 4;

/**
 * Where each related video sits: one size for all, staggered a little in a
 * regular zig-zag so they read as branching rather than as a stacked column.
 */
const STAGGER = [0, 48, 16, 64];
const STILL_WIDTH = 220;

/**
 * Why a related video is here, in a few words: the performers it shares with
 * the one you watched, or failing that, that it is tagged alike.
 */
function relatedBecause(source: MediaCardItem, video: MediaCardItem): string {
  const sourceIds = new Set((source.performers ?? []).map((performer) => performer.id));
  const shared = (video.performers ?? []).filter((performer) => sourceIds.has(performer.id));
  if (shared.length > 0) {
    return `Same performer · ${shared
      .slice(0, 2)
      .map((performer) => performer.name)
      .join(", ")}`;
  }
  return "Similar tags";
}

type Branch = { d: string };

/**
 * "Because you watched …" as a connected chain: the video you watched on the
 * left, glowing lines branching from it to four related videos scattered on
 * the right (the same performers first, then shared tags). The lines are
 * measured from where each video actually sits, so they always land on it.
 * Hovering one lights its branch, with light running along it.
 */
export function BecauseYouWatched({
  item,
  onOpen,
  preview,
}: {
  item: MediaCardItem;
  onOpen: Open;
  preview: boolean;
}) {
  const { data } = useQuery({
    queryKey: qk.relatedItems.forItem(item.id),
    queryFn: async () => {
      const res = await fetch(`/api/media-items/${item.id}/related`);
      if (!res.ok) throw new Error(`Request failed: ${res.status}`);
      return (await res.json()) as { items: MediaCardItem[] };
    },
  });
  const [hovered, setHovered] = useState<number | null>(null);
  const [sourceHovered, setSourceHovered] = useState(false);
  const related = (data?.items ?? []).filter((video) => video.itemType === "video").slice(0, RELATED_SHOWN);

  // Measure where the source and each still really are, and draw a curve
  // between them; again whenever anything changes size.
  const areaRef = useRef<HTMLDivElement>(null);
  const sourceRef = useRef<HTMLButtonElement>(null);
  const stillRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const area = areaRef.current;
    const source = sourceRef.current;
    if (!area || !source) return;
    const draw = () => {
      const box = area.getBoundingClientRect();
      const from = source.getBoundingClientRect();
      const x0 = from.right - box.left;
      const y0 = from.top + from.height / 2 - box.top;
      setSize({ width: box.width, height: box.height });
      setBranches(
        stillRefs.current.slice(0, related.length).map((still) => {
          if (!still) return { d: "" };
          const to = still.getBoundingClientRect();
          const x1 = to.left - box.left;
          const y1 = to.top + to.height / 2 - box.top;
          const bend = (x1 - x0) * 0.5;
          return { d: `M${x0} ${y0} C ${x0 + bend} ${y0}, ${x1 - bend} ${y1}, ${x1} ${y1}` };
        }),
      );
    };
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(area);
    return () => observer.disconnect();
  }, [related.length]);

  if (related.length === 0) return null;

  return (
    <section className="relative px-6 py-14 md:px-14 md:py-16">
      <div className="mb-8 space-y-2">
        <Kicker label="If that did it for you" />
        <h2 className="text-3xl font-black tracking-tight md:text-4xl">
          Because you watched <span className="sensitive text-primary">{item.title}</span>
        </h2>
      </div>

      <div
        ref={areaRef}
        className="relative grid grid-cols-[minmax(0,1fr)] items-center gap-6 md:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] md:gap-24"
      >
        {/* The branches, drawn over the whole area from measured points. */}
        <svg
          aria-hidden
          width={size.width}
          height={size.height}
          className="pointer-events-none absolute inset-0 hidden md:block"
          fill="none"
        >
          <defs>
            <linearGradient id="chain-line" x1="0" x2="1">
              <stop offset="0" stopColor="#ff2d95" />
              <stop offset="1" stopColor="#b026ff" />
            </linearGradient>
          </defs>
          {branches.map((branch, index) => {
            const lit = hovered === index;
            return (
              <path
                key={index}
                d={branch.d}
                stroke="url(#chain-line)"
                strokeWidth={lit ? 3 : 1.5}
                strokeLinecap="round"
                strokeDasharray={lit ? "6 6" : undefined}
                className={cn("transition-all duration-300", lit && "animate-chain-flow")}
                opacity={hovered === null ? 0.55 : lit ? 1 : 0.2}
                style={lit ? { filter: "drop-shadow(0 0 4px #ff2d95)" } : undefined}
              />
            );
          })}
        </svg>

        {/* Where it started. */}
        <button
          ref={sourceRef}
          type="button"
          onClick={() => onOpen(item.id, false)}
          onMouseEnter={() => setSourceHovered(true)}
          onMouseLeave={() => setSourceHovered(false)}
          className="group relative overflow-hidden rounded-sm bg-secondary shadow-[0_30px_60px_-15px_rgba(0,0,0,0.85)] ring-1 ring-primary/40"
        >
          <span className="relative block aspect-video">
            <img
              src={thumbnailUrl(item, "large")}
              alt=""
              style={framingStyle(item)}
              className="sensitive size-full object-cover transition-transform duration-700 group-hover:scale-105"
            />
            {preview && sourceHovered && <PreviewClip itemId={item.id} />}
          </span>
          <span className="absolute inset-0 bg-gradient-to-t from-black/85 via-transparent to-transparent" />
          <span className="absolute left-3 top-3 rounded-full bg-primary px-2.5 py-0.5 text-[10px] font-black uppercase tracking-[0.2em] text-primary-foreground">
            You watched
          </span>
          <span className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-3 p-4 text-left">
            <span className="sensitive line-clamp-2 font-bold leading-snug text-white">{item.title}</span>
            <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-white text-black">
              <Play className="ml-0.5 size-4 fill-current" />
            </span>
          </span>
        </button>

        {/* Where it leads: scattered, not stacked. */}
        <ul className="relative flex flex-col gap-3" onMouseLeave={() => setHovered(null)}>
          {related.map((video, index) => {
            const offset = STAGGER[index % STAGGER.length];
            return (
              <li
                key={video.id}
                style={{ "--offset": `${offset}px` } as React.CSSProperties}
                className="md:[margin-left:var(--offset)]"
              >
                <button
                  type="button"
                  onClick={() => onOpen(video.id, false)}
                  onMouseEnter={() => setHovered(index)}
                  onFocus={() => setHovered(index)}
                  className={cn(
                    "group flex w-fit max-w-full items-center gap-3 rounded-lg p-1.5 text-left transition-colors md:gap-4",
                    hovered === index ? "bg-foreground/[0.06]" : "hover:bg-foreground/[0.04]",
                  )}
                >
                  <span
                    ref={(node) => {
                      stillRefs.current[index] = node;
                    }}
                    // Narrower on a phone, so the words beside it keep some room.
                    className="relative block aspect-video w-32 shrink-0 overflow-hidden rounded-sm bg-secondary md:w-[var(--still)]"
                    style={{ "--still": `${STILL_WIDTH}px` } as React.CSSProperties}
                  >
                    <img
                      src={thumbnailUrl(video)}
                      alt=""
                      loading="lazy"
                      style={framingStyle(video)}
                      className="sensitive size-full object-cover"
                    />
                    {preview && hovered === index && <PreviewClip itemId={video.id} />}
                  </span>
                  <span className="min-w-0 max-w-md space-y-0.5">
                    <span className="sensitive block truncate text-[10px] font-bold uppercase tracking-[0.2em] text-primary/90">
                      {relatedBecause(item, video)}
                    </span>
                    <span
                      className={cn(
                        "sensitive line-clamp-2 text-sm font-bold leading-snug transition-colors md:text-base",
                        hovered === index && "text-primary",
                      )}
                    >
                      {video.title}
                    </span>
                    {video.description && (
                      <span className="sensitive line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                        {video.description}
                      </span>
                    )}
                    <span className="sensitive block truncate text-xs text-muted-foreground/80">
                      {[
                        video.performers
                          ?.slice(0, 2)
                          .map((performer) => performer.name)
                          .join(", "),
                        formatDuration(video.durationSeconds),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
