// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { createContext, useContext, useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowRight, ChevronLeft, ChevronRight, Heart, Info, Play, Shuffle } from "lucide-react";
import type { MediaCardItem } from "../MediaCard";
import { PreviewClip } from "../PreviewClip";
import { BecauseYouWatched, MoodPicker } from "./DiscoverScenes";
import { LibraryScene } from "./LibraryScenes";
import { BrandLogo } from "../BrandLogo";
import { useAppearance, useLightTheme } from "@/lib/appearance";
import { framingStyle, backdropSize, thumbnailUrl, type ThumbnailSize } from "@/lib/mediaItemApi";
import { useProfile } from "@/lib/profile";
import { displayName } from "@/lib/profilesApi";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { cn, formatDuration } from "@/lib/utils";
import { lateHourLine, useNightShift } from "@/lib/nightShift";

type Open = (id: number, autoPlay: boolean) => void;

/**
 * The home page as a sequence of film scenes rather than a page of boxes:
 * no cards, no borders, no rows of tiles. Each part is full-bleed, carried
 * by one large image and big type —
 *
 *   1. the opening shot: tonight's feature, filling the screen, its clip
 *      playing behind the greeting and the title;
 *   2. keep watching: the video you left, over a blurred wash of itself;
 *   3. new from who you follow: a fanned hand of stills beside huge
 *      outlined type;
 *   5. just added, rolled like closing credits over the newest arrival;
 *   6. an end card.
 *
 * Each video appears once. Motion follows the app's rules: clips play only
 * with previews on, discreet mode off, and full motion allowed.
 */
export function EditorialHome({
  featured,
  continueWatching,
  newForYou,
  justAdded,
  recentlyPlayed,
  dailyPick,
  tags,
  loading,
  onOpen,
  resumeAction,
  featureLabel,
}: {
  featured: MediaCardItem[];
  continueWatching: MediaCardItem[];
  newForYou: MediaCardItem[];
  justAdded: MediaCardItem[];
  /** Played videos, finished or not, most recent first: the first seeds "Because you watched". */
  recentlyPlayed: MediaCardItem[];
  dailyPick: MediaCardItem | null;
  tags: { id: number; name: string; itemCount?: number }[];
  loading: boolean;
  onOpen: Open;
  /** Under "Keep watching": the clear-the-list control. */
  resumeAction?: React.ReactNode;
  /** Replaces "Tonight's feature" over the lead, as the muse banner names who it is. */
  featureLabel?: string;
}) {
  const { hoverPreview, discreet, motion, homeOpeningLight, homeOpeningDark } = useAppearance();
  const osReducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const light = useLightTheme();
  // Settings > Home picks the opening for each theme on its own.
  const shelf = (light ? homeOpeningLight : homeOpeningDark) === "tiles";
  const previews = hoverPreview && !discreet;

  const used = new Set<number>();
  const take = (items: MediaCardItem[], count: number) => {
    const out: MediaCardItem[] = [];
    for (const item of items) {
      if (out.length >= count) break;
      if (item.itemType !== "video" || used.has(item.id)) continue;
      used.add(item.id);
      out.push(item);
    }
    return out;
  };

  const [lead] = take(featured.length ? featured : dailyPick ? [dailyPick] : justAdded, 1);
  const resume = take(continueWatching, 6);
  // What's new: the newest in the whole library, whoever is in it. Ones from
  // who you follow are only marked, not given the row.
  const fresh = take(justAdded, NEW_ARRIVALS);
  const followedIds = new Set(newForYou.map((item) => item.id));
  // What "Because you watched" builds on: a video you have played, finished or not.
  // Any of them, picked at random once per visit: always the newest made the
  // row the same every time. The seed is fixed for the visit, so the pick
  // holds still while the list refetches in the background.
  const [playedSeed] = useState(() => Math.random());
  const playedVideos = recentlyPlayed.filter((item) => item.itemType === "video");
  const lastWatched = playedVideos[Math.floor(playedSeed * playedVideos.length)] ?? null;

  if (loading && !lead) return <div className="skeleton -mx-4 -mt-[72px] h-[78vh] md:-mx-6 md:-mt-[calc(80px+var(--masthead-room))]" />;

  return (
    // Scenes run edge to edge, so the page's own gutters are cancelled here.
    <FeatureLabel.Provider value={featureLabel}>
    <div className="-mx-4 -mt-[72px] md:-mx-6 md:-mt-[calc(80px+var(--masthead-room))]">
      {lead &&
        (shelf ? (
          <OpeningShelf
            item={lead}
            preview={previews}
            resume={resume}
            resumeAction={resumeAction}
            followed={newForYou.filter(
              (entry) => entry.itemType === "video" && entry.id !== lead.id && !resume.some((r) => r.id === entry.id),
            )}
            onOpen={onOpen}
          />
        ) : (
          <OpeningShot
            item={lead}
            preview={previews}
            onOpen={onOpen}
            toFinish={continueWatching.length}
            newCount={newForYou.length}
            parallax={motion === "full" && !osReducedMotion}
          />
        ))}
      {/* The library's categories, straight under the hero. The scene bleeds
          past the page's gutters itself, which this page already does, so
          the padding here cancels that out. */}
      <Reveal>
        <div className="px-4 md:px-6">
          <LibraryScene />
        </div>
      </Reveal>
      {/* The shelf opening already holds these, as its strip. */}
      {resume.length > 0 && !shelf && (
        <Reveal>
          <KeepWatching
            items={resume}
            onOpen={onOpen}
            action={resumeAction}
            preview={previews}
          />
        </Reveal>
      )}
      {lastWatched && (
        <Reveal>
          <BecauseYouWatched
            item={lastWatched}
            onOpen={onOpen}
            preview={previews}
          />
        </Reveal>
      )}
      {fresh.length > 0 && (
        <Reveal>
          <NewArrivals
            items={fresh}
            followedIds={followedIds}
            preview={previews}
            onOpen={onOpen}
          />
        </Reveal>
      )}
      <Reveal>
        <MoodPicker tags={tags} onOpen={onOpen} />
      </Reveal>
    </div>
    </FeatureLabel.Provider>
  );
}

/** What the lead is labelled as, when something other than tonight's feature: see EditorialHome. */
const FeatureLabel = createContext<string | undefined>(undefined);

/**
 * A chapter marker: a hairline, then the scene's name.
 */
function Chapter({ label, center = false }: { label: string; center?: boolean }) {
  return (
    <p
      className={cn(
        "flex items-center gap-3 text-xs font-semibold uppercase tracking-[0.3em] text-primary",
        center && "justify-center",
      )}
    >
      <span className="h-px w-8 bg-primary/60" />
      {label}
    </p>
  );
}

/**
 * A scene that fades and rises into place the first time it scrolls into
 * view. With less motion asked for it is simply there.
 */
function Reveal({ children, className }: { children: React.ReactNode; className?: string }) {
  const { motion } = useAppearance();
  const osReduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  const still = motion !== "full" || osReduced;
  const ref = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (!node || still) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setSeen(true);
          observer.disconnect();
        }
      },
      { rootMargin: "0px 0px -10% 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [still]);
  return (
    <div
      ref={ref}
      className={cn(
        "transition-all duration-1000 ease-out",
        still || seen ? "translate-y-0 opacity-100" : "translate-y-10 opacity-0",
        className,
      )}
    >
      {children}
    </div>
  );
}

function greeting(hour: number): string {
  if (hour < 5) return "Up late";
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

/** Performers, each a link to their page, joined like a sentence. */
function PerformerLinks({
  performers,
  max = 2,
}: {
  performers: { id: number; name: string }[];
  max?: number;
}) {
  return (
    <>
      {performers.slice(0, max).map((performer, index) => (
        <span key={performer.id}>
          {index > 0 && ", "}
          <Link
            to="/performer/$performerId"
            params={{ performerId: String(performer.id) }}
            className="underline-offset-4 transition-colors hover:text-primary hover:underline"
          >
            {performer.name}
          </Link>
        </span>
      ))}
    </>
  );
}

/** Who (clickable), then studio and year, as one quiet line. */
function Byline({ item, prefix }: { item: MediaCardItem; prefix?: string }) {
  const performers = item.performers ?? [];
  const rest = [item.studio, item.releaseDate?.slice(0, 4)].filter(Boolean).join(" · ");
  if (performers.length === 0 && !rest) return null;
  return (
    <>
      {prefix}
      <PerformerLinks performers={performers} />
      {performers.length > 0 && rest && " · "}
      {rest}
    </>
  );
}

function Backdrop({
  item,
  className,
  size = "medium",
}: {
  item: MediaCardItem;
  className?: string;
  size?: ThumbnailSize;
}) {
  return (
    <img
      src={thumbnailUrl(item, size)}
      alt=""
      style={framingStyle(item)}
      className={cn("sensitive absolute inset-0 size-full object-cover", className)}
    />
  );
}

/** Scene one: the feature, full screen, with the greeting set over it. */
/** Tonight in a sentence, from what is actually waiting. */
function rundown(toFinish: number, newCount: number): string {
  const parts: string[] = [];
  if (toFinish > 0) parts.push(`${toFinish} ${toFinish === 1 ? "video" : "videos"} to finish`);
  // Lists arrive a page (50) at a time, so a full page means "at least".
  if (newCount > 0) parts.push(`${newCount >= 50 ? "50+" : newCount} new from who you follow`);
  if (parts.length === 0) return "Everything's ready when you are.";
  return `Tonight: ${parts.join(" and ")}.`;
}

function OpeningShot({
  item,
  preview,
  onOpen,
  toFinish,
  newCount,
  parallax,
}: {
  item: MediaCardItem;
  /** Whether previews may play at all (previews on, discreet off). */
  preview: boolean;
  onOpen: Open;
  toFinish: number;
  newCount: number;
  /** Whether the scene may move as the page scrolls. */
  parallax: boolean;
}) {
  const { profile } = useProfile();
  const featureLabel = useContext(FeatureLabel);
  const sectionRef = useRef<HTMLElement>(null);
  const [hovering, setHovering] = useState(false);
  const imageRef = useRef<HTMLDivElement>(null);
  const shadeRef = useRef<HTMLDivElement>(null);
  const wordsRef = useRef<HTMLDivElement>(null);

  // Parallax: as the page scrolls, the picture moves at under half the
  // speed of the page and darkens, and the words fade — the camera pulling
  // away. Written straight to the elements once a frame, so scrolling never
  // re-renders the page.
  //
  // The words only fade; they don't move. Drifting them down pushed the
  // feature's bottom row past the section's clipped edge, so the Play button
  // was sliced in half while the title was still half-visible above it.
  useEffect(() => {
    if (!parallax) return;
    const image = imageRef.current;
    const shade = shadeRef.current;
    const words = wordsRef.current;
    let frame = 0;
    const update = () => {
      frame = 0;
      const height = sectionRef.current?.offsetHeight ?? 1;
      const y = Math.min(Math.max(window.scrollY, 0), height);
      const progress = y / height;
      if (image) image.style.transform = `translate3d(0, ${y * 0.4}px, 0)`;
      if (shade) shade.style.opacity = String(progress * 0.75);
      // Fully readable for the first fifth of the scroll, gone by about
      // three-quarters, by which point the next section has the screen.
      if (words) words.style.opacity = String(Math.min(1, Math.max(0, 1 - (progress - 0.2) * 1.8)));
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (frame) cancelAnimationFrame(frame);
      for (const node of [image, shade, words]) {
        node?.style.removeProperty("transform");
        node?.style.removeProperty("opacity");
      }
    };
  }, [parallax]);

  const now = new Date();
  const date = now.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
  return (
    <section
      ref={sectionRef}
      // At least most of the screen, and taller when the words need it: on a
      // phone the greeting and the feature together outgrow a fixed height.
      className="opening-dark keep-dark relative flex min-h-[88svh] overflow-hidden bg-background text-foreground md:min-h-[max(88vh,640px)]"
      // The clip plays only while the pointer is over the scene.
      onMouseEnter={() => setHovering(true)}
      onMouseLeave={() => setHovering(false)}
    >
      <div ref={imageRef} className="absolute inset-0 md:will-change-transform">
        <Backdrop item={item} size={backdropSize()} className="animate-ken-burns" />
        {preview && hovering && <PreviewClip itemId={item.id} />}
      </div>
      {/* Darkness pooled at the bottom and left, where the words sit, and
          fading into the page below so the scene has no edge. */}
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-black/80 via-black/30 to-transparent" />
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-background via-background/30 to-transparent" />
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_40%,rgba(0,0,0,0.55)_100%)]" />
      <div className="film-grain pointer-events-none absolute inset-0" />
      {/* Deepens as you scroll away from the scene. */}
      <div ref={shadeRef} className="pointer-events-none absolute inset-0 bg-background opacity-0" />

      {/* In the flow rather than pinned to the corners: the welcome at the
          top and the feature at the bottom, with the section growing rather
          than the two running into each other. */}
      <div ref={wordsRef} className="relative flex w-full flex-col justify-between gap-10 md:will-change-[opacity]">
        {/* The welcome, top left, clear of the header — of the taller
            masthead too, which the scene now runs up under. */}
        <div className="px-6 pt-20 md:px-14 md:pt-[calc(7rem+var(--masthead-room))]">
          <p className="text-xs font-semibold uppercase tracking-[0.3em] text-white/60">
            {date} · {greeting(now.getHours())}
          </p>
          <p className="mt-2 text-xl font-black tracking-tight text-white sm:text-2xl md:text-4xl">
            Welcome back{profile && <span className="text-white/60">, {displayName(profile)}</span>}.
          </p>
          <p className="mt-1.5 text-sm text-white/70 md:text-base">{rundown(toFinish, newCount)}</p>
        </div>

        <div className="relative w-full max-w-4xl space-y-4 px-6 pb-10 md:space-y-5 md:px-14 md:pb-14">
          <p className="sensitive text-xs font-semibold uppercase tracking-[0.3em] text-primary">{featureLabel ?? "Tonight's feature"}</p>
          <h1 className="sensitive line-clamp-3 text-4xl font-black leading-[0.95] tracking-tighter text-primary drop-shadow-[0_4px_24px_rgba(0,0,0,0.6)] sm:text-5xl md:text-7xl lg:text-8xl">
            {item.title}
          </h1>
          <p className="sensitive line-clamp-2 text-sm text-white/75 empty:hidden sm:text-base md:line-clamp-none md:text-lg">
            <Byline item={item} />
          </p>
          {item.description && (
            <p className="sensitive line-clamp-2 max-w-2xl text-sm leading-relaxed text-white/65 md:text-base">
              {item.description}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => onOpen(item.id, true)}
              className="flex items-center gap-2.5 rounded-full bg-white px-6 py-2.5 text-base font-bold text-black transition-transform hover:scale-[1.04] md:px-7 md:py-3"
            >
              <Play className="size-5 fill-current" />
              Play
            </button>
            <button
              type="button"
              onClick={() => onOpen(item.id, false)}
              className="flex items-center gap-2 rounded-full px-4 py-2.5 text-base font-semibold text-white/90 transition-colors hover:bg-white/10 md:px-5 md:py-3"
            >
              <Info className="size-5" />
              More about it
            </button>
            {formatDuration(item.durationSeconds) && (
              <span className="text-sm tabular-nums text-white/60">
                {formatDuration(item.durationSeconds)}
              </span>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

/** How long the pointer rests on a shelf tile before its clip plays: the library tiles' dwell. */
const PREVIEW_DELAY_MS = 450;

/** How many posters stand beside the feature on the light shelf. */
const SHELF = 4;

type ShelfFilter = "tonight" | "finish" | "new";

/**
 * Scene one on a light page: a shelf of posters, all one size — tonight's
 * feature, then what you left halfway and what's new from who you follow —
 * pictures in full colour with the words beneath them, so
 * nothing needs a shade to be read. A full-bleed still under white words is
 * a black slab on a light page however it's faded.
 */
function OpeningShelf({
  item,
  resume,
  followed,
  resumeAction,
  preview,
  onOpen,
}: {
  item: MediaCardItem;
  /** Whether previews may play at all (previews on, discreet off). */
  preview: boolean;
  /** Unfinished videos, most recent first. */
  resume: MediaCardItem[];
  /** New from who you follow, newest first. */
  followed: MediaCardItem[];
  /** The clear-the-list control, shown while the shelf holds what's to finish. */
  resumeAction?: React.ReactNode;
  onOpen: Open;
}) {
  const { profile } = useProfile();
  const { hoverZoom } = useAppearance();
  const [filter, setFilter] = useState<ShelfFilter>("tonight");
  const now = new Date();
  const date = now.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });

  // Tonight: two to finish and two new, either side filling in for the other.
  const tonight = (() => {
    const finish = resume.slice(0, Math.max(SHELF / 2, SHELF - followed.length));
    return [...finish, ...followed.slice(0, SHELF - finish.length)];
  })();
  const shelf = filter === "finish" ? resume.slice(0, SHELF) : filter === "new" ? followed.slice(0, SHELF) : tonight;
  const resumeIds = new Set(resume.map((entry) => entry.id));

  const pills: { value: ShelfFilter; label: string }[] = [
    { value: "tonight", label: "Tonight" },
    ...(resume.length > 0 ? [{ value: "finish" as const, label: `To finish · ${resume.length}` }] : []),
    ...(followed.length > 0
      ? [{ value: "new" as const, label: `New · ${followed.length >= 50 ? "50+" : followed.length}` }]
      : []),
  ];

  return (
    // Cleared of the header: the page is pulled up under it for the dark scene.
    <section className="space-y-8 px-6 pb-14 pt-24 md:px-12 md:pb-16 md:pt-[calc(6rem+var(--masthead-room))]">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.3em] text-muted-foreground">
            {date} · {greeting(now.getHours())}
          </p>
          <p className="mt-2 text-3xl font-black leading-none tracking-tight md:text-5xl">
            Welcome back{profile && <>, {displayName(profile)}</>}.
          </p>
        </div>
        {pills.length > 1 && (
          <div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label="Show on the shelf">
            {filter === "finish" && resumeAction}
            {pills.map((pill) => (
              <button
                key={pill.value}
                type="button"
                role="radio"
                aria-checked={filter === pill.value}
                onClick={() => setFilter(pill.value)}
                className={cn(
                  "h-9 rounded-full px-4 text-sm font-semibold transition-colors",
                  filter === pill.value
                    ? "bg-foreground text-background"
                    : "bg-secondary text-foreground/80 hover:bg-accent",
                )}
              >
                {pill.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Every poster the same size: the feature is told apart by its badge.
          From tablet width up they share one row, and the hovered one widens
          to show more of its picture while the rest narrow to make room. */}
      <div className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 md:flex md:h-[min(62vh,600px)] md:gap-4">
        <ShelfPoster item={item} featured unfinished={false} zoom={hoverZoom} preview={preview} onOpen={onOpen} />
        {shelf.map((entry) => (
          <ShelfPoster
            key={entry.id}
            zoom={hoverZoom}
            preview={preview}
            item={entry}
            unfinished={resumeIds.has(entry.id)}
            onOpen={onOpen}
          />
        ))}
      </div>
    </section>
  );
}

/** One of the shelf's smaller posters: to finish (with how far in) or new. */
function ShelfPoster({
  item,
  featured = false,
  unfinished,
  zoom,
  preview,
  onOpen,
}: {
  item: MediaCardItem;
  /** Tonight's feature: badged, and a click plays it. */
  featured?: boolean;
  unfinished: boolean;
  /** Hover zoom (Appearance): the hovered poster widens. */
  zoom: boolean;
  /** Whether its clip may play while hovered. */
  preview: boolean;
  onOpen: Open;
}) {
  const night = useNightShift();
  const featureLabel = useContext(FeatureLabel);
  // The clip starts after a short rest on the tile, so a sweep along the
  // shelf doesn't start five downloads; leaving unmounts it, which stops it.
  const [playing, setPlaying] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  const stop = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setPlaying(false);
  };
  const duration = item.durationSeconds ?? 0;
  const position = item.lastPositionSeconds ?? 0;
  const progress = duration > 0 ? Math.min(100, (position / duration) * 100) : 0;
  const left = duration > position ? formatDuration(duration - position) : null;
  const performers = item.performers ?? [];
  const names = performers.slice(0, 2).map((performer) => performer.name).join(", ");
  const meta = featured
    ? [names || item.studio, formatDuration(item.durationSeconds)].filter(Boolean).join(" · ")
    : unfinished
    ? left && `${left} left`
    : [performers.slice(0, 2).map((performer) => performer.name).join(", ") || item.studio, "new"]
        .filter(Boolean)
        .join(" · ");
  return (
    <button
      type="button"
      // The feature and unfinished ones play (from where you stopped); new
      // ones open their page.
      onClick={() => {
        stop();
        onOpen(item.id, featured || unfinished);
      }}
      onMouseEnter={() => {
        if (preview && item.itemType === "video") timer.current = setTimeout(() => setPlaying(true), PREVIEW_DELAY_MS);
      }}
      onMouseLeave={stop}
      className={cn(
        "group flex min-w-0 flex-col text-left md:basis-0 md:grow",
        zoom && "md:transition-[flex-grow] md:duration-500 md:ease-out md:hover:grow-[2.6] md:focus-visible:grow-[2.6]",
      )}
      aria-label={featured ? `Play ${item.title}` : unfinished ? `Resume ${item.title}` : item.title}
    >
      <span
        className={cn(
          // A fixed share of the row's height on wider screens, so widening
          // the tile uncovers more of the still instead of zooming it.
          "relative block aspect-[9/16] overflow-hidden rounded-2xl bg-muted shadow-[0_24px_48px_-28px_rgba(0,0,0,0.5)] md:aspect-auto md:min-h-0 md:flex-1",
        )}
      >
        {/* Full size: a tall poster crops a narrow slice out of a wide still,
            so a 640px thumbnail ends up stretched several times over. */}
        <Backdrop item={item} size={backdropSize()} />
        {playing && <PreviewClip itemId={item.id} />}
        {featured && (
          <span className="absolute left-3 top-3 rounded-full bg-primary px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.2em] text-primary-foreground shadow">
            {featureLabel ?? (night ? "2 a.m. obsession" : "Tonight’s obsession")}
          </span>
        )}
        {unfinished && (
          <span className="absolute inset-x-0 bottom-0 h-1 bg-black/40">
            <span className="block h-full bg-primary" style={{ width: `${progress}%` }} />
          </span>
        )}
      </span>
      <span className="sensitive mt-3 block truncate text-base font-bold">{item.title}</span>
      <span className="sensitive mt-0.5 block truncate text-sm text-muted-foreground">{meta}</span>
    </button>
  );
}

/** Where each little heart drifts from, and how big, slow and late it is. */
const HEARTS = [
  // A few on the left, by the text.
  { left: 8, top: 18, size: 9, duration: 7, delay: 0 },
  { left: 30, top: 88, size: 8, duration: 7.5, delay: 2.2 },
  { left: 44, top: 30, size: 7, duration: 6, delay: 5 },
  // Thicker towards the right edge.
  { left: 62, top: 60, size: 10, duration: 8, delay: 0.8 },
  { left: 68, top: 12, size: 12, duration: 9, delay: 1.5 },
  { left: 72, top: 84, size: 9, duration: 7, delay: 3.6 },
  { left: 76, top: 38, size: 14, duration: 8.5, delay: 0.3 },
  { left: 80, top: 66, size: 8, duration: 6.5, delay: 4.4 },
  { left: 84, top: 22, size: 10, duration: 7.5, delay: 2.6 },
  { left: 86, top: 92, size: 12, duration: 9, delay: 1.1 },
  { left: 88, top: 50, size: 9, duration: 6, delay: 5.2 },
  { left: 91, top: 6, size: 8, duration: 7, delay: 3.1 },
  { left: 93, top: 74, size: 13, duration: 8, delay: 2 },
  { left: 95, top: 34, size: 7, duration: 6.5, delay: 0.6 },
  { left: 97, top: 58, size: 10, duration: 9.5, delay: 4 },
  { left: 99, top: 16, size: 9, duration: 7.5, delay: 5.8 },
];

/** Little glowing hearts drifting up behind the details, and fading. */
function FloatingHearts() {
  return (
    <div aria-hidden className="touch-hidden pointer-events-none absolute -inset-8 -z-10">
      {HEARTS.map((heart, index) => (
        <Heart
          key={index}
          className="animate-heart-float absolute fill-primary text-primary drop-shadow-[0_0_6px_var(--primary)]"
          style={
            {
              left: `${heart.left}%`,
              top: `${heart.top}%`,
              width: heart.size,
              height: heart.size,
              "--heart-duration": `${heart.duration}s`,
              "--heart-delay": `${heart.delay}s`,
            } as React.CSSProperties
          }
        />
      ))}
    </div>
  );
}

/** Seconds as a clock: 14:32, or 1:02:09 past the hour. */
function formatClock(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = String(total % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

/**
 * Scene two: where you left off, as a cover carousel. The unfinished videos'
 * covers stand in a row in perspective — the one in focus large and square
 * on in the middle, the rest turned away on either side. Its title, time
 * left and progress sit beneath. The arrows, or a click on a side cover,
 * bring another to the middle; a click on the middle one resumes, and
 * hovering it plays its clip.
 */
/** Covers on show at once. */
const COVERS_SHOWN = 5;
/**
 * Where a cover sits beside the one in focus, by how many steps away: each
 * further step slides out a little less, turns further and sits deeper, so
 * a stack of them still peeks out one behind another.
 */
const COVER_SLIDE = [0, 40, 72, 100, 124];
const COVER_DEPTH = [0, 150, 300, 430, 540];
const COVER_TURN = [0, 35, 50, 58, 62];
/** A table's value at a fractional step, so covers glide between places. */
function at(table: number[], step: number): number {
  const d = Math.min(step, table.length - 1);
  const i = Math.min(Math.floor(d), table.length - 2);
  return table[i] + (table[i + 1] - table[i]) * (d - i);
}

/** Where a cover sits, `offset` steps (fractional mid-scroll) from the focus. */
function coverTransform(offset: number): string {
  const d = Math.abs(offset);
  const side = Math.sign(offset);
  return `translateX(${side * at(COVER_SLIDE, d)}%) translateZ(${-at(COVER_DEPTH, d)}px) rotateY(${-side * at(COVER_TURN, d)}deg)`;
}

/** How long after the last scroll event the carousel settles on a cover. */
const SETTLE_MS = 140;

/** How far a sideways scroll travels, in pixels, to turn the carousel one cover. */
const WHEEL_STEP = 70;

function KeepWatching({
  items,
  onOpen,
  action,
  preview,
}: {
  items: MediaCardItem[];
  onOpen: Open;
  action?: React.ReactNode;
  preview: boolean;
}) {
  const night = useNightShift();
  const [index, setIndex] = useState(0);
  const [hovered, setHovered] = useState(false);
  // On a phone only the cover in focus is drawn: the stack behind it is a
  // 3D layer per picture, which Safari on an iPhone keeps in GPU memory.
  const touch = useMediaQuery("(hover: none) and (pointer: coarse)");
  const stage = useRef<HTMLDivElement>(null);
  const touchX = useRef<number | null>(null);
  const count = items.length;

  // Mid-scroll, where the carousel is, between covers; null at rest.
  const [scrolled, setScrolled] = useState<number | null>(null);

  // A sideways swipe on a trackpad (or a tilt wheel) moves the covers with
  // your fingers, continuously, and settles on the nearest one when you stop:
  // a short flick moves one, a long or held swipe runs on to either end. Not
  // passive, so the swipe doesn't also send the browser back a page.
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    let place: number | null = null;
    let settle: ReturnType<typeof setTimeout> | undefined;
    const onWheel = (event: WheelEvent) => {
      if (Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;
      event.preventDefault();
      const from = place ?? Math.min(index, count - 1);
      place = Math.max(0, Math.min(count - 1, from + event.deltaX / WHEEL_STEP));
      setScrolled(place);
      setHovered(false);
      clearTimeout(settle);
      settle = setTimeout(() => {
        if (place !== null) setIndex(Math.round(place));
        place = null;
        setScrolled(null);
      }, SETTLE_MS);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", onWheel);
      clearTimeout(settle);
    };
    // The index changes only as a scroll settles, so re-listening then is free.
  }, [count, index]);

  const scrolling = scrolled !== null;
  const place = scrolled ?? Math.min(index, items.length - 1);
  const focus = Math.round(place);
  const current = items[focus];
  if (!current) return null;

  const go = (to: number) => {
    setIndex(Math.max(0, Math.min(items.length - 1, to)));
    setHovered(false);
  };
  // Up to five covers, the focused one as near the middle as the ends allow.
  // It stays put; a lopsided stack runs on under the text beside it.
  const windowStart = Math.max(0, Math.min(focus - 2, items.length - COVERS_SHOWN));
  const duration = current.durationSeconds ?? 0;
  const position = current.lastPositionSeconds ?? 0;
  const progress = duration > 0 ? Math.min(100, (position / duration) * 100) : 0;
  const left = duration > position ? Math.ceil((duration - position) / 60) : null;

  return (
    <section className="relative overflow-hidden px-6 py-14 md:px-14 md:py-20">
      {/* Above the covers: their 3D stack reaches up into this row, and
          painted later it would sit over the clear-list control. */}
      <div className="relative z-30 mb-10 flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-2">
          <Chapter label={night ? "Still up? Finish it." : "Unfinished. Still aching."} />
          <h2 className="text-3xl font-black tracking-tight md:text-4xl">
            {night ? (
              <>
                Still awake? <span className="text-primary">So are they.</span>
              </>
            ) : (
              <>
                You stopped. <span className="text-primary">They didn’t.</span>
              </>
            )}
          </h2>
        </div>
        {action}
      </div>

      {/* minmax(0, …) even as one column: a plain track grows to fit a long
          unbreakable title and pushes the whole scene off a phone's screen. */}
      <div className="grid grid-cols-[minmax(0,1fr)] items-center gap-10 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:gap-20">
        <div
          ref={stage}
          onTouchStart={(event) => (touchX.current = event.touches[0]?.clientX ?? null)}
          onTouchEnd={(event) => {
            const start = touchX.current;
            const end = event.changedTouches[0]?.clientX;
            touchX.current = null;
            if (start === null || end === undefined || Math.abs(end - start) < 40) return;
            // Like the trackpad: the further the swipe, the more covers it turns.
            const steps = Math.max(1, Math.round(Math.abs(end - start) / 80));
            go(focus + (end < start ? steps : -steps));
          }}
          className="relative flex touch-pan-y items-center justify-center gap-3"
        >
          <button
            type="button"
            onClick={() => go(focus - 1)}
            disabled={focus === 0}
            aria-label="Previous"
            className="z-20 hidden size-11 shrink-0 items-center justify-center rounded-full text-foreground/60 transition-colors hover:bg-foreground/10 hover:text-foreground disabled:opacity-20 md:flex"
          >
            <ChevronLeft className="size-6" />
          </button>

          {/* The covers, in perspective. */}
          <div className="relative aspect-video w-full max-w-md [perspective:1600px]">
            {items.map((item, i) => {
              const offset = i - place;
              const distance = Math.abs(i - focus);
              const centre = i === focus;
              const shown = touch ? centre : i >= windowStart && i < windowStart + COVERS_SHOWN;
              if (touch && !centre) return null;
              return (
                <button
                  key={item.id}
                  type="button"
                  tabIndex={distance <= 1 ? 0 : -1}
                  aria-label={centre ? `Resume ${item.title}` : `Show ${item.title}`}
                  onClick={() => (centre ? onOpen(item.id, true) : go(i))}
                  onMouseEnter={centre ? () => setHovered(true) : undefined}
                  onMouseLeave={centre ? () => setHovered(false) : undefined}
                  className={cn(
                    "group absolute inset-0 overflow-hidden rounded-md bg-secondary shadow-[0_40px_80px_-30px_rgba(0,0,0,0.95)] ring-1 ring-foreground/10 will-change-transform",
                    // Mid-scroll the covers follow the fingers exactly; at
                    // rest they ease into place.
                    scrolling
                      ? "transition-opacity duration-300"
                      : "transition-[transform,opacity] duration-700 ease-[cubic-bezier(0.22,1,0.36,1)]",
                  )}
                  style={{
                    zIndex: 10 - distance,
                    opacity: shown ? 1 : 0,
                    pointerEvents: shown ? undefined : "none",
                    transform: offset === 0 ? "none" : coverTransform(offset),
                  }}
                >
                  <img
                    src={thumbnailUrl(item, "large")}
                    alt=""
                    loading="lazy"
                    style={framingStyle(item)}
                    className="sensitive size-full object-cover"
                  />
                  {centre && preview && hovered && <PreviewClip itemId={item.id} />}
                  <span
                    className={cn(
                      "absolute inset-0 transition-colors duration-700",
                      centre ? "bg-transparent" : distance === 1 ? "bg-black/50" : "bg-black/70",
                    )}
                  />
                  {centre && (
                    <span className="absolute inset-0 flex items-center justify-center opacity-0 transition-opacity duration-300 group-hover:opacity-100">
                      <span className="flex size-14 items-center justify-center rounded-full bg-white/95 text-black shadow-lg">
                        <Play className="ml-0.5 size-5 fill-current" />
                      </span>
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => go(focus + 1)}
            disabled={focus === items.length - 1}
            aria-label="Next"
            className="z-20 hidden size-11 shrink-0 items-center justify-center rounded-full text-foreground/60 transition-colors hover:bg-foreground/10 hover:text-foreground disabled:opacity-20 md:flex"
          >
            <ChevronRight className="size-6" />
          </button>
        </div>

        {/* The one in focus, in full. */}
        <div className="relative isolate z-20">
          {/* The stack fades away under the text rather than cutting off. */}
          <div
            aria-hidden
            className="pointer-events-none absolute -inset-y-16 -left-32 right-0 -z-10 hidden bg-gradient-to-r from-transparent via-background/85 to-background lg:block"
          />
          <FloatingHearts />
          <div key={current.id} className="relative animate-fade-in space-y-5">
            <p className="sensitive line-clamp-3 text-2xl font-black leading-tight tracking-tight md:text-4xl">
              {current.title}
            </p>
            <p className="sensitive text-sm text-foreground/80">
              <Byline item={current} />
            </p>
            {current.description && (
              <p className="sensitive line-clamp-3 max-w-lg text-sm leading-relaxed text-muted-foreground">
                {current.description}
              </p>
            )}
            <div className="max-w-sm space-y-2">
              <div className="flex justify-between font-mono text-xs tabular-nums text-muted-foreground">
                <span>
                  {formatClock(position)} / {formatClock(duration)}
                </span>
                <span className="text-primary">{left !== null ? `${left} min left` : "Pick up again"}</span>
              </div>
              <span className="block h-1 overflow-hidden rounded-full bg-foreground/10">
                <span
                  className="block h-full rounded-full bg-primary shadow-[0_0_8px_var(--primary)]"
                  style={{ width: `${progress}%` }}
                />
              </span>
            </div>
            <button
              type="button"
              onClick={() => onOpen(current.id, true)}
              className="flex items-center gap-2 rounded-full bg-foreground px-6 py-2.5 text-sm font-bold text-background transition-transform hover:scale-105"
            >
              <Play className="size-4 fill-current" />
              Resume
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}

/** How many videos New arrivals ranks. */
const NEW_ARRIVALS = 10;

/**
 * Scene three: what's new — the newest in the whole library — as a top-ten
 * chart: equal stills in one row you swipe along, newest first, each with a huge outlined
 * number over its corner and its title underneath. Nothing overlaps another
 * video, and the order reads at a glance.
 */
function NewArrivals({
  items,
  followedIds,
  preview,
  onOpen,
}: {
  items: MediaCardItem[];
  /** Of `items`, the ones from who you follow: marked under their title. */
  followedIds: Set<number>;
  preview: boolean;
  onOpen: Open;
}) {
  const night = useNightShift();
  const [hovered, setHovered] = useState<number | null>(null);
  const touch = useMediaQuery("(hover: none)");
  const reduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  const row = useRef<HTMLOListElement>(null);
  // Whether there's more to either side, for the arrows.
  const [ends, setEnds] = useState({ start: true, end: false });
  const measure = () => {
    const el = row.current;
    if (!el) return;
    setEnds({ start: el.scrollLeft <= 4, end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 4 });
  };
  useEffect(() => {
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [items.length]);
  // A page at a time: most of what's on screen, so one still stays in view
  // to keep your place.
  const page = (direction: 1 | -1) => {
    const el = row.current;
    if (!el) return;
    el.scrollBy({ left: direction * el.clientWidth * 0.8, behavior: reduced ? "auto" : "smooth" });
  };
  return (
    <section className="relative overflow-hidden pt-16 pb-10 md:pt-24 md:pb-14">
      {/* The word itself, enormous and hollow, behind everything. */}
      <p
        aria-hidden
        className="touch-hidden pointer-events-none absolute left-4 top-6 md:left-8 select-none text-[22vw] font-black uppercase leading-none tracking-tighter opacity-20 md:text-[16vw]"
        style={{ WebkitTextStroke: "2px var(--foreground)", color: "transparent" }}
      >
        New
      </p>

      <div className="relative px-6 md:px-14">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-4">
            <Chapter label={night ? "Fresh for the night shift" : "Fresh sins, still warm"} />
            <h2 className="text-4xl font-black leading-[0.95] tracking-tighter md:text-6xl">
              {night ? (
                <>
                  Fresh <span className="text-primary">after dark</span>
                </>
              ) : (
                <>
                  Freshly <span className="text-primary">unwrapped</span>
                </>
              )}
            </h2>
          </div>
          <div className="flex items-center gap-5">
            <Link
              to="/browse"
              search={{}}
              className="flex w-fit items-center gap-2 border-b border-foreground pb-0.5 text-sm font-bold transition-colors hover:border-primary hover:text-primary"
            >
              See everything new
              <ArrowRight className="size-4" />
            </Link>
            {/* For a mouse; a trackpad or a finger just swipes. */}
            <div className="hidden items-center gap-1 md:flex">
              <button
                type="button"
                onClick={() => page(-1)}
                disabled={ends.start}
                aria-label="Previous"
                className="flex size-10 items-center justify-center rounded-full text-foreground/80 transition-colors hover:bg-foreground/10 hover:text-foreground disabled:opacity-25"
              >
                <ChevronLeft className="size-5" />
              </button>
              <button
                type="button"
                onClick={() => page(1)}
                disabled={ends.end}
                aria-label="Next"
                className="flex size-10 items-center justify-center rounded-full text-foreground/80 transition-colors hover:bg-foreground/10 hover:text-foreground disabled:opacity-25"
              >
                <ChevronRight className="size-5" />
              </button>
            </div>
          </div>
        </div>

        {/* The chart: one row, swiped along, snapping to each still. */}
        <ol
          ref={row}
          onScroll={measure}
          className="-mx-6 mt-8 flex snap-x snap-mandatory scroll-px-6 gap-4 overflow-x-auto overscroll-x-contain px-6 pb-2 pt-2 scrollbar-hide md:-mx-14 md:mt-12 md:scroll-px-14 md:gap-5 md:px-14"
          onMouseLeave={() => setHovered(null)}
        >
          {items.map((item, index) => {
            const lit = hovered === index;
            const meta = [item.studio, formatDuration(item.durationSeconds)].filter(Boolean).join(" · ");
            return (
              <li key={item.id} className="w-[82vw] shrink-0 snap-start pl-7 sm:w-[55vw] md:w-[38vw] md:pl-8 lg:w-[29vw] 2xl:w-[24vw]">
                <button
                  type="button"
                  onClick={() => onOpen(item.id, false)}
                  onMouseEnter={() => setHovered(index)}
                  onFocus={() => setHovered(index)}
                  onBlur={() => setHovered(null)}
                  aria-label={`${index + 1}. ${item.title}`}
                  className="group block w-full text-left focus-visible:outline-none"
                >
                  <span className="relative block">
                    {/* The place in the chart, hollow and quiet, half over the left edge. */}
                    <span
                      aria-hidden
                      className={cn(
                        "pointer-events-none absolute -left-7 top-1/2 z-10 -translate-y-1/2 select-none font-black leading-none tracking-tighter transition-colors duration-300 md:-left-8",
                        // Two digits take a size down, so "10" doesn't swallow its still.
                        index >= 9 ? "text-[3.75rem] tracking-[-0.08em] md:text-[4.5rem]" : "text-[4.5rem] md:text-[5.5rem]",
                        // Lit: still hollow, just outlined in the accent.
                        lit ? "text-transparent" : "text-background/50",
                      )}
                      style={{
                        WebkitTextStroke: lit ? "2px var(--primary)" : "1.5px color-mix(in oklch, var(--foreground) 40%, transparent)",
                      }}
                    >
                      {index + 1}
                    </span>
                    <span
                      className={cn(
                        "relative block aspect-video overflow-hidden rounded-sm bg-secondary shadow-[0_20px_40px_-20px_rgba(0,0,0,0.9)] transition-[transform,opacity] duration-500 ease-out group-focus-visible:ring-2 group-focus-visible:ring-primary",
                        lit && "-translate-y-1",
                        hovered !== null && !lit && "opacity-60",
                      )}
                    >
                      <Backdrop
                        item={item}
                        className="transition-transform duration-700 ease-out group-hover:scale-105 motion-reduce:group-hover:scale-100"
                      />
                      {preview && lit && !touch && <PreviewClip itemId={item.id} />}
                    </span>
                  </span>
                  <span className="mt-4 block space-y-0.5 pl-6 md:pl-7">
                    <span
                      className={cn(
                        "sensitive line-clamp-2 block text-sm font-bold leading-snug transition-colors md:text-base",
                        lit ? "text-foreground" : "text-foreground/80",
                      )}
                    >
                      {item.title}
                    </span>
                    {(meta || followedIds.has(item.id)) && (
                      <span className="sensitive block truncate text-xs text-muted-foreground">
                        {[followedIds.has(item.id) && "Who you follow", meta].filter(Boolean).join(" · ")}
                      </span>
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}

/**
 * Behind the closing card: the library's own stills, tilted, blurred and
 * dimmed into a wall, fading out to the edges and darkest behind the words —
 * texture, not content.
 */
function StillWall({ items }: { items: MediaCardItem[] }) {
  const seen = new Set<number>();
  const stills = items.filter((item) => {
    if (item.itemType !== "video" || seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
  if (stills.length < 4) return null;
  // Four rows of eight, each taking the next stills in turn, repeating the
  // few there are if need be.
  const rows = [0, 1, 2, 3].map((row) => Array.from({ length: 8 }, (_, i) => stills[(row * 8 + i) % stills.length]));
  return (
    <div
      aria-hidden
      className="touch-hidden pointer-events-none absolute inset-0 [mask-image:radial-gradient(ellipse_70%_80%_at_50%_50%,black_20%,transparent_75%)]"
    >
      {/* The wall, tilted; each row slides one way, the next the other. */}
      <div className="absolute -inset-x-[10%] top-1/2 flex -translate-y-1/2 -rotate-6 flex-col gap-3 opacity-30 blur-[2px]">
        {rows.map((row, rowIndex) => (
          <div
            key={rowIndex}
            className={cn("flex w-max gap-3", rowIndex % 2 === 0 ? "animate-strip-left" : "animate-strip-right")}
            style={{ "--strip-duration": `${80 + rowIndex * 15}s` } as React.CSSProperties}
          >
            {/* Twice over, for a seamless loop. */}
            {[...row, ...row].map((item, index) => (
              <div key={index} className="relative aspect-video w-[clamp(180px,17vw,340px)] shrink-0 overflow-hidden rounded-sm">
                <Backdrop item={item} />
              </div>
            ))}
          </div>
        ))}
      </div>
      {/* Darkest in the middle, where the words sit. */}
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_35%_45%_at_50%_50%,var(--background)_0%,transparent_100%)] opacity-90" />
    </div>
  );
}

/**
 * Scene six: the closing card. Where the page ends, it says so and offers
 * the next step — a random video, the whole library, the feed, or back up to
 * the feature — instead of ending on a logo with nothing to do.
 */
export function EndCard({ onOpen, stills }: { onOpen: Open; stills: MediaCardItem[] }) {
  const night = useNightShift();
  const [rolling, setRolling] = useState(false);

  async function surprise() {
    setRolling(true);
    try {
      const seed = Math.floor(Math.random() * 1_000_000);
      const res = await fetch(`/api/media-items?type=video&sort=random&seed=${seed}`);
      if (!res.ok) return;
      const { items } = (await res.json()) as { items: MediaCardItem[] };
      const pick = items.find((item) => item.itemType === "video");
      if (pick) onOpen(pick.id, true);
    } finally {
      setRolling(false);
    }
  }

  return (
    <section className="relative flex flex-col items-center gap-5 overflow-hidden px-6 py-28 text-center">
      <StillWall items={stills} />
      {/* A soft pool of the accent colour behind the words. */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "radial-gradient(ellipse 40% 60% at 50% 50%, color-mix(in oklch, var(--primary) 16%, transparent), transparent 70%)",
        }}
      />
      {/* The logo with its one tagline, as everywhere else. */}
      <div className="relative mb-4">
        <BrandLogo size="hero" className="items-center" />
      </div>
      <div className="relative space-y-2">
        <p className="text-3xl font-black tracking-tight md:text-5xl">
          {night ? (
            <>
              {lateHourLine()} <span className="text-primary">You know why you’re here.</span>
            </>
          ) : (
            <>
              Feeling <span className="text-primary">wicked</span> tonight?
            </>
          )}
        </p>
        <p className="mx-auto max-w-none text-balance text-muted-foreground md:text-lg">
          {night
            ? "No one’s watching. No one’s judging. Let it pick the thing you’d never admit to in daylight."
            : "Let it pick for you. Something filthy, something new, something you won’t admit to in the morning."}
        </p>
      </div>
      <div className="relative flex flex-wrap items-center justify-center gap-3 pt-2">
        <button
          type="button"
          onClick={() => void surprise()}
          disabled={rolling}
          className="flex items-center gap-2 rounded-full bg-foreground px-6 py-2.5 text-sm font-bold text-background transition-transform hover:scale-[1.04] disabled:opacity-70"
        >
          <Shuffle className={cn("size-4", rolling && "animate-spin")} />
          Tempt me
        </button>
        <Link
          to="/browse"
          className="flex items-center gap-2 rounded-full px-5 py-2.5 text-sm font-semibold text-foreground/90 ring-1 ring-border transition-colors hover:bg-foreground/10"
        >
          Browse the library
          <ArrowRight className="size-4" />
        </Link>
        <Link
          to="/feed"
          className="flex items-center gap-2 rounded-full px-5 py-2.5 text-sm font-semibold text-foreground/90 ring-1 ring-border transition-colors hover:bg-foreground/10"
        >
          Open the feed
          <ArrowRight className="size-4" />
        </Link>
      </div>
    </section>
  );
}
