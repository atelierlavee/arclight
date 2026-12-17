// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useRef, useState } from "react";
import type React from "react";
import { useNavigate } from "@tanstack/react-router";
import { Play } from "lucide-react";
import { useAppearance } from "@/lib/appearance";
import {
  formatWatchTime,
  type hallOfFame,
  type Insights,
  type InsightPerformer,
  type InsightItem,
} from "@/lib/insights";
import { thumbnailUrl } from "@/lib/mediaItemApi";
import {
  circleStyle,
  performerBannerUrl,
  performerPortraitUrl,
  portraitStyle,
} from "@/lib/performerApi";
import { cn } from "@/lib/utils";
import { Bars } from "./Bars";
import {
  greeting,
  hourName,
  numberOneFacts,
  numberOneTrivia,
  openingFigure,
  podiumTop,
  watchHistograms,
  WEEKDAY_NAMES,
  WEEKDAYS,
} from "./statsData";
import { useCountUp } from "./useCountUp";
import type { Headline } from "./useHeadline";

/** The brand's pink-to-violet, for the one word in each scene that matters. */
export const GRADIENT = "brand-word";

/** Fades a scene's content up the first time it scrolls into view. */
function useReveal<T extends HTMLElement>() {
  const { motion } = useAppearance();
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (
      motion !== "full" ||
      !node ||
      typeof IntersectionObserver === "undefined"
    )
      return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setSeen(true);
          observer.disconnect();
        }
      },
      { threshold: 0.2 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [motion]);
  const shown = motion !== "full" || seen;
  return [
    ref,
    cn(
      "transition-[opacity,translate] duration-1000 ease-out",
      shown ? "opacity-100" : "translate-y-10 opacity-0",
    ),
  ] as const;
}

/**
 * One screen of the story: at least the height of the window, its content
 * centred, with either a picture filling it behind a dark wash or, without
 * one, the page's plain dark.
 */
export function Scene({
  id,
  backdrop,
  backdropStyle,
  full = true,
  children,
}: {
  id?: string;
  backdrop?: string | null;
  backdropStyle?: React.CSSProperties;
  /** A whole screen; off for the denser sections at the end. */
  full?: boolean;
  children: React.ReactNode;
}) {
  const { discreet } = useAppearance();
  const [revealRef, revealClass] = useReveal<HTMLDivElement>();
  const pictured = Boolean(backdrop) && !discreet;
  return (
    <section
      id={id}
      className={cn(
        "relative isolate flex scroll-mt-16 items-center overflow-hidden",
        full ? "min-h-[calc(100svh-60px)] py-20" : "py-20 md:py-28",
      )}
    >
      {pictured && (
        <>
          <img
            src={backdrop ?? undefined}
            alt=""
            aria-hidden
            style={backdropStyle}
            className="absolute inset-0 -z-20 h-full w-full object-cover"
          />
          <div className="absolute inset-0 -z-10 bg-gradient-to-r from-background via-background/80 to-background/20" />
          <div className="absolute inset-0 -z-10 bg-gradient-to-t from-background via-transparent to-background/60" />
        </>
      )}
      <div
        ref={revealRef}
        className={cn(
          "mx-auto w-full max-w-[1320px] px-4 md:px-8",
          revealClass,
        )}
      >
        {children}
      </div>
    </section>
  );
}

/** The small line above each scene's headline. */
export function Kicker({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-xs font-semibold uppercase tracking-[0.3em] text-muted-foreground md:text-sm">
      {children}
    </p>
  );
}

/** A scene's title for the denser sections, in the same voice as the big ones. */
export function SceneTitle({
  kicker,
  children,
}: {
  kicker: string;
  children: React.ReactNode;
}) {
  return (
    <div className="mb-12">
      <Kicker>{kicker}</Kicker>
      <h2 className="mt-3 text-5xl font-black leading-[0.95] tracking-tighter md:text-7xl">
        {children}
      </h2>
    </div>
  );
}

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;

// --- 1. The hours ------------------------------------------------------------

export function HoursScene({
  name,
  total,
  videos,
  performers,
  studios,
  hasHistory,
}: {
  name: string | null;
  total: number;
  videos: number;
  performers: number;
  studios: number;
  hasHistory: boolean;
}) {
  const shown = useCountUp(total);
  const { big, unit } = openingFigure(total, shown);
  return (
    <Scene>
      <Kicker>
        {greeting()}
        {name && (
          <span className="sensitive normal-case tracking-normal">
            , {name}
          </span>
        )}
      </Kicker>
      {hasHistory ? (
        <>
          <h1 className="mt-6 font-black leading-[0.8] tracking-tighter">
            <span className="block text-[32vw] tabular-nums sm:text-[13rem] lg:text-[17rem]">
              {big}
            </span>
            <span
              className={cn("block text-5xl sm:text-7xl lg:text-8xl", GRADIENT)}
            >
              {unit} of desire.
            </span>
          </h1>
          <p className="mt-10 max-w-2xl text-xl leading-relaxed text-muted-foreground md:text-2xl">
            Spread across <Em>{plural(videos, "video")}</Em>
            {performers > 0 && (
              <>
                , <Em>{plural(performers, "performer")}</Em>
              </>
            )}
            {studios > 0 && (
              <>
                {" "}
                and <Em>{plural(studios, "studio")}</Em>
              </>
            )}
            . Here's what they say about you.
          </p>
        </>
      ) : (
        <>
          <h1 className="mt-6 max-w-4xl text-6xl font-black leading-[0.9] tracking-tighter sm:text-8xl">
            Your sins <span className={GRADIENT}>start here.</span>
          </h1>
          <p className="mt-8 max-w-xl text-xl text-muted-foreground">
            Watch, finish and rate, and this page writes your confession: every
            obsession, every hour, every habit, and a shelf of trophies to show for it.
          </p>
        </>
      )}
    </Scene>
  );
}

const Em = ({ children }: { children: React.ReactNode }) => (
  <span className="font-semibold tabular-nums text-foreground">{children}</span>
);

// --- 2. The #1 performer ----------------------------------------------------

/** How much of your watching a performer was in: time, distinct videos, and share of the total. */
function performerFigures(data: Insights, performerId: number) {
  const featuring = new Set(
    data.items
      .filter((i) => i.performerIds.includes(performerId))
      .map((i) => i.id),
  );
  let seconds = 0;
  let total = 0;
  const videos = new Set<number>();
  for (const entry of data.log) {
    total += entry.seconds;
    if (featuring.has(entry.mediaItemId)) {
      seconds += entry.seconds;
      videos.add(entry.mediaItemId);
    }
  }
  return {
    seconds,
    videos: videos.size,
    share: total > 0 ? Math.round((seconds / total) * 100) : 0,
  };
}

/** The wide picture for a performer: their banner where they have one, else the portrait. */
function performerPicture(performer: InsightPerformer) {
  return performer.hasBanner
    ? performerBannerUrl(performer)
    : performerPortraitUrl(performer);
}

/**
 * Your #1 performer, full-bleed: their picture fills the screen edge to edge,
 * the name huge across the bottom over a dark fade, what they took of your
 * time in one line beneath, and the four close behind after it. Hovering one
 * of those four puts them in the spotlight — picture, name and figures —
 * until the pointer leaves.
 */
export function PerformerScene({
  data,
  hall,
}: {
  data: Insights;
  hall: ReturnType<typeof hallOfFame>;
}) {
  const navigate = useNavigate();
  const { discreet } = useAppearance();
  const [spotlightId, setSpotlightId] = useState<number | null>(null);
  const top = podiumTop(hall, data.performers);
  if (top.length === 0) return null;

  const first = top[0].performer;
  const runners = hall.performersByTime
    .slice(1, 5)
    .map(({ performer }) => performer);
  const cast = [first, ...runners];
  const rank = Math.max(
    0,
    cast.findIndex((p) => p.id === spotlightId),
  );
  const performer = cast[rank];

  const go = (id: number) =>
    void navigate({
      to: "/performer/$performerId",
      params: { performerId: String(id) },
    });
  const { seconds, videos, share } = performerFigures(data, performer.id);
  const figures = [
    seconds >= 60 && `${formatWatchTime(seconds)} together`,
    videos > 0
      ? plural(videos, "video") + " watched"
      : plural(performer.videoCount, "video") + " in your library",
    share > 0 && `${share}% of all your time`,
  ].filter(Boolean);

  return (
    <section className="relative isolate flex min-h-[calc(100svh-60px)] items-end overflow-hidden">
      {/* Every picture laid in at once and crossfaded, so a hover swaps instantly. */}
      {!discreet &&
        cast.map((p) => {
          const picture = performerPicture(p);
          return (
            picture && (
              <img
                key={p.id}
                src={picture}
                alt=""
                aria-hidden
                style={p.hasBanner ? undefined : portraitStyle(p)}
                className={cn(
                  "absolute inset-0 -z-20 h-full w-full object-cover transition-opacity duration-500 ease-out",
                  p.id === performer.id ? "opacity-100" : "opacity-0",
                )}
              />
            )
          );
        })}
      {/* Dark from the bottom, where the words are; the top edge stays a sharp cut. */}
      <div className="absolute inset-0 -z-10 bg-black/30" />
      <div className="absolute inset-0 -z-10 bg-gradient-to-t from-background via-background/65 to-background/10" />

      <div className="mx-auto w-full max-w-[1320px] px-4 pb-16 pt-40 md:px-8 md:pb-20">
        <Kicker>
          {rank === 0 ? "Your #1 obsession" : `Your #${rank + 1}`}
        </Kicker>
        {/* Keyed on the performer so the name and figures fade in afresh on each swap. */}
        <div key={performer.id} className="animate-fade-up">
          <button
            type="button"
            onClick={() => go(performer.id)}
            className="group mt-4 block text-left"
          >
            <h2 className="sensitive break-words text-7xl font-black leading-[0.82] tracking-tighter transition-opacity group-hover:opacity-80 sm:text-9xl lg:text-[11rem]">
              <FirstNameGradient name={performer.name} />
            </h2>
          </button>
          <p className="mt-6 text-xl text-foreground/85 md:text-2xl">
            {figures.map((f, i) => (
              <span key={i}>
                {i > 0 && <span className="mx-3 text-[#ff2d95]">·</span>}
                {f}
              </span>
            ))}
          </p>
        </div>

        {runners.length > 0 && (
          <div className="mt-12">
            <p className="text-[11px] font-semibold uppercase tracking-[0.25em] text-muted-foreground">
              Hot on its heels
            </p>
            <ol
              className="mt-5 flex flex-wrap gap-x-8 gap-y-6"
              onMouseLeave={() => setSpotlightId(null)}
              onBlur={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget))
                  setSpotlightId(null);
              }}
            >
              {runners.map((p) => {
                const src = performerPortraitUrl(p);
                const lit = p.id === performer.id;
                return (
                  <li key={p.id}>
                    <button
                      type="button"
                      onClick={() => go(p.id)}
                      onMouseEnter={() => setSpotlightId(p.id)}
                      onFocus={() => setSpotlightId(p.id)}
                      className="group flex w-28 flex-col items-center text-center outline-none"
                    >
                      <span
                        className={cn(
                          "relative transition-transform duration-300 ease-out",
                          lit && "-translate-y-1.5",
                        )}
                      >
                        {/* The ring lights up in the brand gradient while they're in the spotlight. */}
                        <span
                          className={cn(
                            "block rounded-full p-[3px] transition-colors duration-300",
                            lit
                              ? "bg-gradient-to-br from-[#ff2d95] to-[#b026ff]"
                              : "bg-foreground/15",
                          )}
                        >
                          <span className="block size-24 overflow-hidden rounded-full bg-muted">
                            {src && (
                              <img
                                src={src}
                                alt=""
                                loading="lazy"
                                style={circleStyle(p)}
                                className={cn(
                                  "size-full object-cover transition-[scale] duration-500 ease-out",
                                  lit && "scale-110",
                                )}
                              />
                            )}
                          </span>
                        </span>
                      </span>
                      <span
                        className={cn(
                          "sensitive mt-3 line-clamp-1 max-w-full font-bold transition-colors",
                          lit && "text-[#ff5fa8]",
                        )}
                      >
                        {p.name}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </div>
        )}
      </div>
    </section>
  );
}

/** A name with its first word in the brand gradient: "Mia" lit, "Rose" white. */
function FirstNameGradient({ name }: { name: string }) {
  const space = name.indexOf(" ");
  if (space < 0) return <span className={GRADIENT}>{name}</span>;
  return (
    <>
      <span className={GRADIENT}>{name.slice(0, space)}</span>
      {name.slice(space)}
    </>
  );
}

// --- 3. The #1 video ---------------------------------------------------------

/**
 * Your #1 video, told by its count: how many times you played it, enormous on
 * the left, and the video itself in a wide frame on the right with its title
 * and a button to make it one more. Without plays, the time spent with it
 * stands in.
 */
export function VideoScene({
  data,
  headline,
  onOpenItem,
  onPlayItem,
}: {
  data: Insights;
  headline: Headline;
  onOpenItem: (id: number) => void;
  onPlayItem: (id: number, resume?: boolean) => void;
}) {
  const { set } = useAppearance();
  const plays = headline?.item.playCount ?? 0;
  const shown = Math.round(useCountUp(plays));
  if (!headline) return null;
  const { item, seconds, names, isPinned } = headline;
  const facts = numberOneFacts(numberOneTrivia(data, item.id, seconds));
  const stats = [
    plays > 0 && seconds >= 60 && `${formatWatchTime(seconds)} watched`,
    ...facts,
  ].filter(Boolean);

  return (
    <Scene>
      <Kicker>
        {isPinned ? "The one you crowned" : "The one you kept coming back to"}
      </Kicker>
      <div className="mt-6 grid items-center gap-12 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
        {/* The count, as big as the page will take. */}
        <div>
          {plays > 0 ? (
            <>
              <p className="font-black leading-[0.8] tracking-tighter">
                <span className="text-[40vw] tabular-nums sm:text-[15rem] lg:text-[19rem]">
                  {shown}
                </span>
                <span
                  className={cn(
                    "text-[20vw] sm:text-[8rem] lg:text-[10rem]",
                    GRADIENT,
                  )}
                >
                  ×
                </span>
              </p>
              <p className="mt-4 text-2xl font-bold tracking-tight md:text-3xl">
                {plays === 1
                  ? "play. Just the once — so far."
                  : "plays. You just couldn't stay away."}
              </p>
            </>
          ) : (
            <>
              <p className="text-[22vw] font-black leading-[0.8] tracking-tighter tabular-nums sm:text-[9rem] lg:text-[11rem]">
                {formatWatchTime(seconds)}
              </p>
              <p className="mt-4 text-2xl font-bold tracking-tight md:text-3xl">
                spent with this one.
              </p>
            </>
          )}
        </div>

        {/* The video, in a wide frame, with its title and the way back in. */}
        <div>
          <button
            type="button"
            onClick={() => onPlayItem(item.id)}
            aria-label={`Play ${item.title}`}
            className="group relative block aspect-video w-full overflow-hidden rounded-2xl bg-muted shadow-2xl shadow-black/60"
          >
            <img
              src={thumbnailUrl(item, "large")}
              alt=""
              className="size-full object-cover transition-[scale] duration-700 ease-out group-hover:scale-[1.04]"
            />
            <span className="absolute inset-0 flex items-center justify-center bg-black/0 transition-colors duration-300 group-hover:bg-black/35">
              <span className="flex size-16 scale-90 items-center justify-center rounded-full bg-white/90 text-black opacity-0 transition-[opacity,scale] duration-300 group-hover:scale-100 group-hover:opacity-100">
                <Play className="ml-1 size-7 fill-current" />
              </span>
            </span>
          </button>

          <button
            type="button"
            onClick={() => onOpenItem(item.id)}
            className="group mt-6 block text-left"
          >
            <h2 className="sensitive break-words text-3xl font-black leading-tight tracking-tighter transition-opacity group-hover:opacity-80 md:text-5xl">
              {item.title}
            </h2>
          </button>
          {names && (
            <p className="sensitive mt-2 text-lg text-foreground/80">{names}</p>
          )}
          {stats.length > 0 && (
            <p className="mt-1 text-muted-foreground">
              {stats.map((f, i) => (
                <span key={i}>
                  {i > 0 && <span className="mx-2.5 text-[#ff2d95]">·</span>}
                  {f}
                </span>
              ))}
            </p>
          )}

          <div className="mt-6 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => onPlayItem(item.id)}
              className="flex items-center gap-2 rounded-full bg-foreground px-6 py-3 text-base font-semibold text-background transition-opacity hover:opacity-90"
            >
              <Play className="size-5 fill-current" />{" "}
              {plays > 0 ? "Make it one more" : "Play it again"}
            </button>
            <button
              type="button"
              onClick={() => onOpenItem(item.id)}
              className="rounded-full px-4 py-3 text-base font-semibold text-muted-foreground transition-colors hover:text-foreground"
            >
              Details
            </button>
            {isPinned && (
              <button
                type="button"
                onClick={() => set({ hallOfFamePin: 0 })}
                className="text-sm text-muted-foreground hover:text-foreground hover:underline"
              >
                Unpin
              </button>
            )}
          </div>
        </div>
      </div>
    </Scene>
  );
}

// --- 4. On repeat ------------------------------------------------------------

export function RepeatScene({
  hall,
  onOpenItem,
}: {
  hall: ReturnType<typeof hallOfFame>;
  onOpenItem: (id: number) => void;
}) {
  const played = hall.videosByPlays.slice(0, 5);
  const rated = hall.videosByRating.slice(0, 5);
  if (played.length === 0 && rated.length === 0) return null;
  return (
    <Scene>
      <Kicker>On repeat</Kicker>
      <h2 className="mt-3 text-5xl font-black leading-[0.95] tracking-tighter md:text-7xl">
        You couldn't <span className={GRADIENT}>stop.</span>
      </h2>
      <div className="mt-14 grid gap-14 lg:grid-cols-2">
        <BigList
          title="Most played"
          items={played}
          detail={(i) => `${i.playCount}×`}
          onOpen={onOpenItem}
        />
        <BigList
          title="Highest rated"
          items={rated}
          detail={(i) => "★".repeat(i.rating ?? 0)}
          onOpen={onOpenItem}
        />
      </div>
    </Scene>
  );
}

function BigList({
  title,
  items,
  detail,
  onOpen,
}: {
  title: string;
  items: InsightItem[];
  detail: (item: InsightItem) => string;
  onOpen: (id: number) => void;
}) {
  if (items.length === 0) return null;
  return (
    <div>
      <p className="mb-5 text-[11px] font-semibold uppercase tracking-[0.25em] text-muted-foreground">
        {title}
      </p>
      <ol className="space-y-4">
        {items.map((item, i) => (
          <li key={item.id}>
            <button
              type="button"
              onClick={() => onOpen(item.id)}
              className="group flex w-full items-center gap-5 text-left"
            >
              <span
                className={cn(
                  "w-7 shrink-0 font-mono text-2xl font-bold tabular-nums",
                  i === 0 ? "text-[#ff2d95]" : "text-muted-foreground",
                )}
              >
                {i + 1}
              </span>
              <span className="block aspect-video w-32 shrink-0 overflow-hidden rounded-lg bg-muted sm:w-40">
                <img
                  src={thumbnailUrl(item)}
                  alt=""
                  loading="lazy"
                  className="size-full object-cover transition-[scale] duration-500 group-hover:scale-[1.05]"
                />
              </span>
              <span className="sensitive min-w-0 flex-1 text-lg font-semibold leading-snug text-foreground/85 transition-colors group-hover:text-foreground">
                <span className="line-clamp-2">{item.title}</span>
              </span>
              <span className="shrink-0 tabular-nums text-muted-foreground">
                {detail(item)}
              </span>
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}

// --- 5. The clock ------------------------------------------------------------

export function ClockScene({
  data,
  lateShare,
}: {
  data: Insights;
  lateShare: number;
}) {
  const { byHour, byWeekday } = watchHistograms(data.log);
  const primeHour = byHour.indexOf(Math.max(...byHour));
  const bestDay = byWeekday.indexOf(Math.max(...byWeekday));
  const late = Math.round(lateShare * 100);
  const [hourNumber, meridiem] = hourName(primeHour).split(" ");
  const time = (v: number) => (v > 0 ? formatWatchTime(v) : "nothing");

  return (
    <Scene>
      <Kicker>When the urge hits</Kicker>
      <h2 className="mt-3 text-4xl font-black tracking-tighter md:text-6xl">
        You come alive at
      </h2>
      <p className="mt-2 font-black leading-[0.8] tracking-tighter">
        <span
          className={cn(
            "text-[30vw] tabular-nums sm:text-[12rem] lg:text-[15rem]",
            GRADIENT,
          )}
        >
          {hourNumber}
        </span>
        <span className="ml-3 text-5xl uppercase text-muted-foreground md:text-7xl">
          {meridiem}
        </span>
      </p>
      <p className="mt-6 max-w-2xl text-xl text-muted-foreground md:text-2xl">
        <Em>{late}%</Em> of it happens after 10 pm
        {late >= 50 ? " — a creature of the night." : "."} And{" "}
        <Em>{WEEKDAY_NAMES[bestDay]}</Em> is your day.
      </p>
      <div className="mt-14 grid gap-12 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Bars
          values={byHour}
          labels={byHour.map((_, h) => hourName(h))}
          axisLabels={byHour.map(
            (_, h) => `${h % 12 === 0 ? 12 : h % 12}${h < 12 ? "a" : "p"}`,
          )}
          format={time}
          labelEvery={3}
        />
        <Bars values={byWeekday} labels={WEEKDAYS} format={time} />
      </div>
    </Scene>
  );
}

// --- 6. The streak -----------------------------------------------------------

export function StreakScene({
  current,
  longest,
  activeDays,
  averageDay,
}: {
  current: number;
  longest: number;
  activeDays: number;
  averageDay: number;
}) {
  const figures = [
    {
      value: String(longest),
      unit: longest === 1 ? "day" : "days",
      label: "Longest streak",
    },
    {
      value: String(activeDays),
      unit: activeDays === 1 ? "day" : "days",
      label: "Days you gave in",
    },
    {
      value: formatWatchTime(averageDay),
      unit: "",
      label: "On an average day",
    },
  ];
  return (
    <Scene>
      <Kicker>Devotion</Kicker>
      <p className="mt-4 font-black leading-[0.8] tracking-tighter">
        <span className="text-[34vw] tabular-nums sm:text-[13rem] lg:text-[17rem]">
          {current}
        </span>
        <span className={cn("ml-4 text-5xl md:text-8xl", GRADIENT)}>
          {current === 1 ? "day" : "days"}
        </span>
      </p>
      <p className="mt-6 text-2xl font-bold tracking-tight md:text-3xl">
        {current > 0
          ? "in a row, and counting."
          : "since your last session. Time to start again?"}
      </p>
      <dl className="mt-16 grid gap-10 sm:grid-cols-3">
        {figures.map((f) => (
          <div key={f.label} className="flex flex-col-reverse">
            <dt className="mt-2 text-[11px] font-semibold uppercase tracking-[0.25em] text-muted-foreground">
              {f.label}
            </dt>
            <dd className="text-5xl font-black tabular-nums tracking-tighter md:text-6xl">
              {f.value}
              {f.unit && (
                <span className="ml-2 text-2xl text-muted-foreground">
                  {f.unit}
                </span>
              )}
            </dd>
          </div>
        ))}
      </dl>
    </Scene>
  );
}
