// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useLayoutEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Play, Shuffle } from "lucide-react";
import type { MediaCardItem } from "../MediaCard";
import { PreviewClip } from "../PreviewClip";
import { framingStyle, thumbnailUrl } from "@/lib/mediaItemApi";
import { qk } from "@/lib/queryKeys";
import { cn, formatDuration } from "@/lib/utils";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { useAppearance } from "@/lib/appearance";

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

const newSeed = () => Math.floor(Math.random() * 1_000_000);

/** A line under each mood, chosen by its name so a mood always says the same thing. */
const TAGLINES = [
  "Slow, close and very, very warm.",
  "Turn the lights down. Turn it up.",
  "Exactly what you came here for.",
  "No rush. No limits. No regrets.",
  "The kind of night you don’t tell anyone about.",
  "Bold, bare and impossible to look away from.",
  "Some cravings don’t wait.",
  "Soft hands. Hard to forget.",
  "Give in. You know you want to.",
  "Heat that lingers long after the credits.",
  "Tonight, indulge a little more.",
  "Dangerously easy to lose an hour in.",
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
 * "What's the mood tonight?" as tabs over a bento grid. Your biggest tags
 * are the moods, in a row of pills with a highlight that glides to the one
 * you pick; under them, five of that mood's videos — one large, four beside
 * it — that play their clip only while pointed at. Switching mood or
 * shuffling deals five new ones, which settle in one after another.
 */
export function MoodPicker({
  tags,
  onOpen,
}: {
  tags: { id: number; name: string; itemCount?: number }[];
  onOpen: Open;
}) {
  const moods = [...tags]
    .filter((tag) => (tag.itemCount ?? 0) > 0)
    .sort((a, b) => (b.itemCount ?? 0) - (a.itemCount ?? 0))
    .slice(0, MOODS);
  const [pickedId, setPickedId] = useState<number | null>(null);
  const [seed, setSeed] = useState(newSeed);
  const [hovered, setHovered] = useState<number | null>(null);
  const { hoverPreview, discreet } = useAppearance();
  const touch = useMediaQuery("(hover: none)");
  const previews = hoverPreview && !discreet && !touch;
  const mood = moods.find((tag) => tag.id === pickedId) ?? moods[0];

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
    // The last hand stays up while the next is fetched, so the grid never
    // collapses to nothing between moods.
    placeholderData: (previous) => previous,
  });
  const picks = data ?? [];

  // The gliding highlight: measured off the selected pill.
  const tabsRef = useRef<HTMLDivElement>(null);
  const [glide, setGlide] = useState<{ left: number; width: number } | null>(null);
  useLayoutEffect(() => {
    const tab = tabsRef.current?.querySelector<HTMLElement>(`[data-mood="${mood?.id}"]`);
    if (tab) setGlide({ left: tab.offsetLeft, width: tab.offsetWidth });
  }, [mood?.id, moods.length]);

  if (moods.length < 3 || !mood) return null;

  function choose(id: number) {
    setPickedId(id);
    setHovered(null);
    // A fresh deal every time, even for the mood already on.
    setSeed(newSeed());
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

  return (
    <section className="relative px-6 py-16 md:px-14 md:py-24">
      <div className="flex flex-wrap items-end justify-between gap-6">
        <div>
          <Kicker label="Pick a mood" />
          <h2 className="mt-3 text-3xl font-black tracking-tight md:text-5xl">What’s the mood tonight?</h2>
          <p key={mood.id} className="animate-fade-up mt-3 text-base text-muted-foreground md:text-lg">
            {lineFirst}
            {lineRest.length > 0 && <span className="text-primary"> {lineRest.join(" ")}</span>}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setSeed(newSeed())}
          aria-label="Shuffle"
          title="Five more in this mood"
          className="flex size-11 items-center justify-center rounded-full bg-foreground/[0.06] text-foreground/80 ring-1 ring-foreground/10 backdrop-blur transition-colors hover:bg-foreground/10 hover:text-foreground"
        >
          <Shuffle className={cn("size-[18px]", isFetching && "animate-spin")} />
        </button>
      </div>

      {/* The moods: a row of pills, the picked one under a gliding highlight. */}
      <div className="-mx-6 mt-8 overflow-x-auto px-6 [scrollbar-width:none] md:mx-0 md:px-0">
        <div
          ref={tabsRef}
          role="tablist"
          aria-label="Moods"
          onKeyDown={onTabKey}
          className="relative inline-flex gap-1 rounded-full bg-foreground/[0.04] p-1 ring-1 ring-foreground/10 backdrop-blur-md"
        >
          {glide && (
            <span
              aria-hidden
              className="absolute inset-y-1 rounded-full bg-primary shadow-[0_6px_24px_-6px_var(--primary)] transition-[left,width] duration-300 ease-out motion-reduce:transition-none"
              style={{ left: glide.left, width: glide.width }}
            />
          )}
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
                  "sensitive relative z-10 flex shrink-0 items-baseline gap-1.5 whitespace-nowrap rounded-full px-4 py-2 text-sm font-semibold capitalize transition-colors duration-300",
                  active ? "text-primary-foreground" : "text-foreground/65 hover:text-foreground",
                )}
              >
                {tag.name}
                <span className={cn("text-[11px] tabular-nums", active ? "text-primary-foreground/70" : "text-muted-foreground")}>
                  {tag.itemCount}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* The bento: one large, four beside it. */}
      <div
        role="tabpanel"
        aria-label={`${mood.name} videos`}
        className="mt-8 grid gap-3 md:mt-10 md:grid-cols-4 md:grid-rows-2 md:gap-4"
        onMouseLeave={() => setHovered(null)}
      >
        {picks.map((item, index) => {
          const big = index === 0;
          const lit = hovered === item.id;
          const meta = [item.studio, formatDuration(item.durationSeconds)].filter(Boolean).join(" · ");
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onOpen(item.id, false)}
              onMouseEnter={() => setHovered(item.id)}
              onFocus={() => setHovered(item.id)}
              onBlur={() => setHovered(null)}
              aria-label={item.title}
              className={cn(
                "animate-soft-pop group relative overflow-hidden rounded-2xl bg-secondary text-left ring-1 ring-foreground/10 transition-[box-shadow,transform] duration-300 hover:-translate-y-0.5 hover:shadow-[0_24px_48px_-20px_rgba(0,0,0,0.9)] hover:ring-foreground/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary motion-reduce:animate-none motion-reduce:hover:translate-y-0",
                big ? "aspect-video md:col-span-2 md:row-span-2 md:aspect-auto" : "aspect-video",
              )}
              style={{ animationDelay: `${index * 60}ms` }}
            >
              <img
                src={thumbnailUrl(item, big ? "large" : "medium")}
                alt=""
                loading="lazy"
                style={framingStyle(item)}
                className="sensitive absolute inset-0 size-full object-cover transition-transform duration-700 ease-out group-hover:scale-105 motion-reduce:group-hover:scale-100"
              />
              {previews && lit && <PreviewClip itemId={item.id} />}
              <span className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/10 to-transparent" />
              <span className={cn("absolute inset-x-0 bottom-0 flex items-end justify-between gap-3", big ? "p-5 md:p-7" : "p-3.5")}>
                <span className="min-w-0">
                  <span
                    className={cn(
                      "sensitive line-clamp-2 block font-bold leading-snug text-white",
                      big ? "text-xl md:text-3xl" : "text-sm",
                    )}
                  >
                    {item.title}
                  </span>
                  {meta && (
                    <span className={cn("sensitive mt-1 block truncate text-white/65", big ? "text-sm" : "text-xs")}>
                      {meta}
                    </span>
                  )}
                </span>
                <span
                  aria-hidden
                  className={cn(
                    "flex shrink-0 items-center justify-center rounded-full bg-white/15 text-white ring-1 ring-white/25 backdrop-blur-md transition-[opacity,transform] duration-300",
                    big ? "size-12" : "size-8",
                    lit ? "scale-100 opacity-100" : "scale-90 opacity-0",
                  )}
                >
                  <Play className={cn("fill-current", big ? "ml-0.5 size-5" : "ml-px size-3.5")} />
                </span>
              </span>
            </button>
          );
        })}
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
        <Kicker label="More like this" />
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
