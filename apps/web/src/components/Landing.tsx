// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Check,
  ChevronDown,
  Crown,
  EyeOff,
  FolderOpen,
  Heart,
  ListVideo,
  Lock,
  Pin,
  Play,
  Scissors,
  Search,
  Shuffle,
  Sparkles,
} from "lucide-react";
import { BrandLogo } from "@/components/BrandLogo";
import { cn } from "@/lib/utils";

/**
 * What Arc Light is, before you sign in: a quiet, dark page. One line of what
 * it is with the app under it, then each part of the app as a row of words
 * beside its screen, three privacy promises, and the way in.
 *
 * Covers are dark placeholders unless images are dropped in
 * src/assets/landing/, or the signed-in preview (AuthGate, ?landing) passes
 * the library's thumbnails. Never shown under a tab disguise (AuthGate).
 */

/** Images dropped in src/assets/landing/ fill every cover on the page. */
const OWN_COVERS = Object.values(
  import.meta.glob<string>("../assets/landing/*.{jpg,jpeg,png,webp,avif}", { eager: true, query: "?url", import: "default" }),
);

// Placeholder covers: dark, low-key tones, so the screens read as the app
// rather than as colour.
const GLOWS: [string, string][] = [
  ["#27272a", "#18181b"],
  ["#2e2533", "#17141b"],
  ["#232a33", "#14171c"],
  ["#33282a", "#1a1516"],
  ["#2a2a35", "#16161c"],
  ["#2b2f2a", "#161815"],
  ["#30253a", "#18131d"],
  ["#2d2a26", "#171513"],
];

type Callout = { icon: typeof Play; text: string };

type Chapter = {
  key: string;
  label: string;
  light: [string, string];
  kicker: string;
  /** Two lines; the second is set in the brand's light. */
  title: [string, string];
  body: string;
  points: string[];
  /** Two notes floating beside the screen, pointing out what's special here. */
  callouts: [Callout, Callout];
  view: React.ComponentType<{ stills: string[] }>;
};

const CHAPTERS: Chapter[] = [
  {
    key: "home",
    label: "Home",
    light: ["#ff2d95", "#7a1fff"],
    kicker: "Arc Light",
    title: ["Your collection,", "in its best light."],
    body: "It finds every video on your drive, fills in who and what they are, and gives you a beautiful place to watch them, on your server and nowhere else.",
    points: ["Keep watching", "New for you", "A daily pick"],
    callouts: [{ icon: Play, text: "Picks up at 24:10" }, { icon: Sparkles, text: "3 new from people you follow" }],
    view: HomeView,
  },
  {
    key: "folders",
    label: "Folders",
    light: ["#ff7a45", "#ff2d95"],
    kicker: "Folders",
    title: ["Your drive,", "as a wall of light."],
    body: "Every folder on your disk becomes a tile. Pin the ones you love, see what's new this week, and play, shuffle or resume a whole folder in one click.",
    points: ["Play, shuffle, resume", "Pinned folders", "Duplicates found"],
    callouts: [{ icon: Sparkles, text: "4 new this week" }, { icon: Shuffle, text: "Shuffle a whole folder" }],
    view: FoldersView,
  },
  {
    key: "inbox",
    label: "Inbox",
    light: ["#00c6ff", "#b026ff"],
    kicker: "Inbox",
    title: ["Names, faces, dates.", "Filled in."],
    body: "New videos are matched to scene databases for their cast, studio, date and story. Approve one and it's filed where it belongs.",
    points: ["Cast and studio", "Release dates", "One-click approve"],
    callouts: [{ icon: Sparkles, text: "Matched in seconds" }, { icon: Check, text: "Cast and date filled in" }],
    view: InboxView,
  },
  {
    key: "player",
    label: "Player",
    light: ["#2d6bff", "#ff2d95"],
    kicker: "Player",
    title: ["Right where", "you left off."],
    body: "A player that remembers your place on every device, marks your best bits, and keeps a queue of what's next.",
    points: ["Resume anywhere", "Best bits", "Up next queue"],
    callouts: [{ icon: Play, text: "Resumes on every screen" }, { icon: Scissors, text: "3 best bits marked" }],
    view: PlayerView,
  },
  {
    key: "feed",
    label: "Feed",
    light: ["#b026ff", "#ff7a45"],
    kicker: "Feed",
    title: ["Never miss", "a new release."],
    body: "Follow performers, studios and series; every new release lands in your feed, with a calendar of what's out this week.",
    points: ["Follow anyone", "Release calendar", "Weekly quests"],
    callouts: [{ icon: Sparkles, text: "5 releases this week" }, { icon: Heart, text: "Following 24" }],
    view: FeedView,
  },
  {
    key: "tiers",
    label: "Tiers",
    light: ["#f97316", "#7c3aed"],
    kicker: "Tier lists",
    title: ["Rank what", "you love."],
    body: "Drag performers and scenes into tiers, keep a wanted list of what's missing, and let the guide suggest what to try next.",
    points: ["Drag to rank", "Wanted list", "Taste map"],
    callouts: [{ icon: Crown, text: "Drag to rank" }, { icon: Sparkles, text: "Suggestions from your taste" }],
    view: TiersView,
  },
  {
    key: "private",
    label: "Private",
    light: ["#5b21b6", "#ec4899"],
    kicker: "Private by design",
    title: ["Made for the things", "you don't share."],
    body: "No cloud and no account anywhere else. Blur the screen in one click, hide what you choose in a vault, and sign in with a fingerprint.",
    points: ["Your server only", "Discreet mode", "Vault and passkeys"],
    callouts: [{ icon: EyeOff, text: "Blur in one click" }, { icon: Lock, text: "Nothing leaves your server" }],
    view: DiscreetView,
  },
];

export function Landing({
  setup,
  onEnter,
  stills = [],
}: {
  setup: boolean;
  onEnter: () => void;
  /** Thumbnail URLs for the covers (signed-in preview only). */
  stills?: string[];
}) {
  const cta = setup ? "Set up Arc Light" : "Sign in";
  const scroller = useRef<HTMLDivElement>(null);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const onScroll = () => setScrolled(el.scrollTop > 20);
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, []);

  const [hero, ...features] = CHAPTERS;

  return (
    <div ref={scroller} className="keep-dark fixed inset-0 overflow-y-auto overflow-x-hidden bg-[#09090b] text-zinc-100 antialiased">
      <header
        className={cn(
          "sticky top-0 z-30 transition-colors duration-300",
          scrolled ? "bg-[#09090b]/80 shadow-[0_1px_0_rgb(255_255_255/0.06)] backdrop-blur-xl" : "",
        )}
      >
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-6">
          <BrandLogo size="nav" tagline={false} />
          <div className="flex items-center gap-6">
            <button
              type="button"
              onClick={() => scroller.current?.querySelector("#features")?.scrollIntoView({ behavior: "smooth" })}
              className="hidden text-sm text-zinc-400 transition-colors hover:text-white sm:block"
            >
              Features
            </button>
            <button
              type="button"
              onClick={onEnter}
              className="rounded-full bg-white px-4 py-1.5 text-sm font-medium text-black transition-colors hover:bg-zinc-200"
            >
              {cta}
            </button>
          </div>
        </div>
      </header>

      {/* Hero: what it is, in one line, and the app under it. */}
      <section className="relative isolate">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[640px]"
          style={{ background: "radial-gradient(ellipse 50% 60% at 50% 0%, rgb(255 45 149 / 0.16), transparent 70%)" }}
        />
        <div className="mx-auto max-w-3xl px-6 pt-20 text-center md:pt-28">
          <p className="landing-rise inline-flex items-center gap-2 rounded-full border border-white/10 px-3 py-1 text-xs text-zinc-400">
            <Lock className="size-3" /> Self-hosted media library
          </p>
          <h1 className="landing-rise mt-6 text-balance text-5xl font-semibold tracking-[-0.04em] [animation-delay:60ms] md:text-7xl">
            {hero.title[0]}
            <br />
            <span className="brand-flow bg-clip-text text-transparent">{hero.title[1]}</span>
          </h1>
          <p className="landing-rise mx-auto mt-6 max-w-xl text-pretty text-lg leading-relaxed text-zinc-400 [animation-delay:120ms]">
            A private media library for the videos on your own drive. It finds every one, fills in who
            and what they are, and gives you a beautiful place to watch them.
          </p>
          <div className="landing-rise mt-9 flex flex-wrap justify-center gap-3 [animation-delay:180ms]">
            <button
              type="button"
              onClick={onEnter}
              className="group flex h-11 items-center gap-2 rounded-full bg-white px-6 text-sm font-medium text-black transition-colors hover:bg-zinc-200"
            >
              {cta}
              <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
            </button>
            <button
              type="button"
              onClick={() => scroller.current?.querySelector("#features")?.scrollIntoView({ behavior: "smooth" })}
              className="flex h-11 items-center gap-1.5 rounded-full border border-white/10 px-6 text-sm font-medium text-zinc-300 transition-colors hover:border-white/20 hover:text-white"
            >
              Learn more <ChevronDown className="size-4" />
            </button>
          </div>
        </div>

        <div className="landing-rise mx-auto mt-16 max-w-5xl px-6 [animation-delay:260ms] md:mt-20">
          <Screen chapter={hero} stills={stills} />
        </div>
      </section>

      {/* Features: one quiet row each, words beside the part of the app. */}
      <section id="features" className="mx-auto max-w-6xl scroll-mt-16 px-6 pt-32 md:pt-40">
        <Seen className="mx-auto max-w-2xl text-center">
          <p className="text-sm font-medium text-[#ff5fae]">Features</p>
          <h2 className="mt-3 text-balance text-3xl font-semibold tracking-[-0.03em] md:text-5xl">
            Everything a private collection needs.
          </h2>
        </Seen>
        <div className="mt-20 space-y-28 md:mt-28 md:space-y-36">
          {features.map((c, i) => (
            <FeatureRow key={c.key} chapter={c} flip={i % 2 === 1} stills={stills} />
          ))}
        </div>
      </section>

      {/* Privacy, in three plain lines. */}
      <section className="mx-auto mt-32 max-w-6xl px-6 md:mt-44">
        <div className="grid gap-px overflow-hidden border-y border-white/[0.06] md:grid-cols-3">
          {PROMISES.map(({ icon: Icon, title, text }) => (
            <Seen key={title} className="py-10 md:px-8 md:first:pl-0 md:[&:not(:first-child)]:border-l md:[&:not(:first-child)]:border-white/[0.06]">
              <Icon className="size-5 text-[#ff5fae]" />
              <p className="mt-4 font-medium">{title}</p>
              <p className="mt-1.5 text-sm leading-relaxed text-zinc-400">{text}</p>
            </Seen>
          ))}
        </div>
      </section>

      {/* The way in. */}
      <section className="px-6 py-32 text-center md:py-40">
        <Seen>
          <h2 className="text-balance text-4xl font-semibold tracking-[-0.03em] md:text-6xl">Your library is waiting.</h2>
          <p className="mx-auto mt-5 max-w-md text-zinc-400">
            {setup ? "Create the one account this server will have, and point it at your drive." : "Sign in to pick up where you left off."}
          </p>
          <button
            type="button"
            onClick={onEnter}
            className="group mx-auto mt-9 flex h-11 items-center gap-2 rounded-full bg-white px-6 text-sm font-medium text-black transition-colors hover:bg-zinc-200"
          >
            {cta}
            <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
          </button>
        </Seen>
      </section>

      <footer className="border-t border-white/[0.06]">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-6 py-8 text-xs text-zinc-500">
          <BrandLogo size="nav" tagline={false} className="opacity-60" />
          <span>Runs on your server. Nothing leaves it.</span>
        </div>
      </footer>
    </div>
  );
}

const PROMISES = [
  { icon: Lock, title: "Your server only", text: "No cloud, no tracking, no account anywhere else." },
  { icon: EyeOff, title: "Discreet mode", text: "Blur every cover in one click, and keep a vault for the rest." },
  { icon: Sparkles, title: "Passkeys", text: "Sign in with a fingerprint or face instead of a password." },
];

/** One feature: kicker, title, a line or two, three points, and its screen. */
function FeatureRow({ chapter, flip, stills }: { chapter: Chapter; flip: boolean; stills: string[] }) {
  return (
    <div className="grid items-center gap-10 md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] md:gap-16 lg:gap-20">
      <Seen className={cn("min-w-0", flip && "md:order-2")}>
        <p className="text-sm font-medium text-[#ff5fae]">{chapter.kicker}</p>
        <h3 className="mt-3 text-balance text-3xl font-semibold tracking-[-0.03em] md:text-4xl">
          {chapter.title[0]} <span className="text-zinc-500">{chapter.title[1]}</span>
        </h3>
        <p className="mt-4 leading-relaxed text-zinc-400">{chapter.body}</p>
        <ul className="mt-6 space-y-2.5 text-sm text-zinc-300">
          {chapter.points.map((p) => (
            <li key={p} className="flex items-center gap-2.5">
              <Check className="size-4 text-[#ff5fae]" strokeWidth={2.5} /> {p}
            </li>
          ))}
        </ul>
      </Seen>
      <Seen className={cn("min-w-0", flip && "md:order-1")}>
        <Screen chapter={chapter} stills={stills} />
      </Seen>
    </div>
  );
}

/** The app's screen, drawn sharp and scaled to its column. */
function Screen({ chapter, stills }: { chapter: Chapter; stills: string[] }) {
  const View = chapter.view;
  return (
    <Fit>
      <div className="relative overflow-hidden rounded-xl bg-[#0f0f12] shadow-[0_0_0_1px_rgb(255_255_255/0.08),0_40px_100px_-30px_rgb(0_0_0/0.9)]">
        <View stills={stills} />
      </div>
    </Fit>
  );
}

/** Rises into place the first time it scrolls into view. */
function Seen({ className, children }: { className?: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || shown) return;
    if (typeof IntersectionObserver === "undefined") {
      setShown(true);
      return;
    }
    const io = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting) {
          setShown(true);
          io.disconnect();
        }
      },
      { threshold: 0.15 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [shown]);
  return (
    <div ref={ref} className={cn(shown ? "landing-rise" : "opacity-0", className)}>
      {children}
    </div>
  );
}

/** How wide the previews are drawn; they're scaled to whatever room there is. */
const PREVIEW_WIDTH = 720;

/**
 * Draws its child at PREVIEW_WIDTH and scales it to fit the space it's given,
 * so a preview reads as one sharp screenshot at any window size rather than
 * reflowing or running off the bottom.
 */
function Fit({ children, width = PREVIEW_WIDTH }: { children: React.ReactNode; width?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [height, setHeight] = useState<number | null>(null);
  useEffect(() => {
    const outer = box.current;
    const content = inner.current;
    if (!outer || !content || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const s = Math.min(outer.clientWidth / width, 1.5);
      setScale(s);
      setHeight(content.offsetHeight * s);
    };
    const ro = new ResizeObserver(measure);
    ro.observe(outer);
    ro.observe(content);
    return () => ro.disconnect();
  }, [width]);
  return (
    <div ref={box} className="w-full min-w-0 overflow-visible [contain:inline-size]" style={height ? { height } : undefined}>
      <div ref={inner} className="relative left-1/2 origin-top" style={{ width, transform: `translateX(-50%) scale(${scale})` }}>
        {children}
      </div>
    </div>
  );
}

function Cover({ seed, stills, className, children }: { seed: number; stills: string[]; className?: string; children?: React.ReactNode }) {
  const [a, b] = GLOWS[((seed % GLOWS.length) + GLOWS.length) % GLOWS.length];
  const pool = OWN_COVERS.length ? OWN_COVERS : stills;
  const photo = pool.length ? pool[seed % pool.length] : null;
  return (
    <div
      data-pop
      className={cn("relative shrink-0 overflow-hidden", className)}
      style={{ background: `linear-gradient(${(seed * 47) % 360}deg, ${a}, ${b})`, ["--i" as string]: seed % 8 }}
    >
      {photo ? (
        <img src={photo} alt="" loading="lazy" decoding="async" className="absolute inset-0 size-full object-cover" />
      ) : (
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_30%_20%,rgb(255_255_255/0.08),transparent_60%)]" />
      )}
      {children}
    </div>
  );
}

/* ── The views: each part of the app, drawn with its real labels ──────── */

function ViewBar({ current }: { current: string }) {
  return (
    <div className="flex h-10 items-center gap-4 border-b border-white/[0.06] px-4 text-[11px]">
      <BrandLogo size="sm" tagline={false} className="[&>span]:!text-[15px]" />
      <div className="hidden gap-3.5 text-white/40 sm:flex">
        {["Home", "Folders", "Feed", "Channels"].map((l) => (
          <span key={l} className={cn(l === current && "font-semibold text-white")}>{l}</span>
        ))}
      </div>
      <div className="ml-auto flex items-center gap-2.5 text-white/45">
        <Search className="size-3.5" />
        <span className="size-5 rounded-full bg-gradient-to-br from-[#ff2d95] to-[#7a1fff]" />
      </div>
    </div>
  );
}

function HomeView({ stills }: { stills: string[] }) {
  return (
    <div>
      <ViewBar current="Home" />
      <Cover seed={3} stills={stills} className="aspect-[2/1]">
        <div className="absolute inset-0 bg-gradient-to-t from-[#0b0810] via-[#0b0810]/30 to-transparent" />
        <div className="absolute bottom-5 left-5 space-y-2">
          <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-[#ff8cc6]">Today's pick</p>
          <p className="text-lg font-semibold">Something you haven't seen in a while</p>
          <div className="flex gap-2">
            <span className="flex h-7 items-center gap-1.5 rounded-full bg-white px-3.5 text-[11px] font-semibold text-black">
              <Play className="size-3 fill-current" /> Play
            </span>
            <span className="flex h-7 items-center gap-1.5 rounded-full bg-white/15 px-3.5 text-[11px]">
              <Heart className="size-3" /> Save
            </span>
          </div>
        </div>
      </Cover>
      <div className="space-y-2 p-4">
        <p className="text-[11px] font-semibold">Keep watching</p>
        <div className="grid grid-cols-3 gap-2">
          {[11, 12, 13].map((s) => (
            <Cover key={s} seed={s} stills={stills} className="aspect-video rounded-lg">
              <div className="absolute inset-x-0 bottom-0 h-[3px] bg-black/40">
                <div className="h-full bg-[#ff2d95]" style={{ width: `${30 + ((s * 23) % 55)}%` }} />
              </div>
            </Cover>
          ))}
        </div>
      </div>
    </div>
  );
}

const FOLDERS: { name: string; span: string; badge?: "pin" | "new" }[] = [
  { name: "Favourites", span: "col-span-2 row-span-2", badge: "pin" },
  { name: "2024", span: "" },
  { name: "Archive", span: "row-span-2" },
  { name: "New arrivals", span: "", badge: "new" },
  { name: "Weekend", span: "col-span-2" },
  { name: "Series", span: "col-span-2" },
];

function FoldersView({ stills }: { stills: string[] }) {
  return (
    <div>
      <ViewBar current="Folders" />
      <div className="flex items-center gap-2 px-4 pt-3 text-[11px]">
        <FolderOpen className="size-3.5 text-white/50" />
        <span className="font-semibold">Collection</span>
        <span className="text-white/35">· 3,960 videos</span>
        <span className="ml-auto flex gap-1.5">
          <span className="flex h-6 items-center gap-1 rounded-full bg-white px-2.5 font-semibold text-black">
            <Play className="size-2.5 fill-current" /> Play
          </span>
          <span className="flex h-6 items-center gap-1 rounded-full bg-white/10 px-2.5">
            <Shuffle className="size-2.5" /> Shuffle
          </span>
        </span>
      </div>
      {/* Placed in this order the tiles fill the 4 × 3 grid exactly. */}
      <div className="grid aspect-[16/10] grid-cols-4 grid-rows-3 gap-2 p-4">
        {FOLDERS.map((f, i) => (
          <Cover key={f.name} seed={30 + i} stills={stills} className={cn("rounded-lg", f.span)}>
            <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/5 to-transparent" />
            <span className="absolute bottom-2 left-2.5 text-[11px] font-semibold">{f.name}</span>
            {f.badge === "pin" && (
              <span className="absolute left-2 top-2 flex items-center gap-1 rounded-full bg-black/50 px-2 py-0.5 text-[9px] font-semibold backdrop-blur">
                <Pin className="size-2.5" /> Pinned
              </span>
            )}
            {f.badge === "new" && (
              <span className="absolute right-2 top-2 rounded-full bg-[#ff2d95] px-2 py-0.5 text-[9px] font-bold">4 new</span>
            )}
          </Cover>
        ))}
      </div>
    </div>
  );
}

function InboxView({ stills }: { stills: string[] }) {
  return (
    <div>
      <ViewBar current="Home" />
      <div className="grid gap-4 p-4 sm:grid-cols-[1fr_1.1fr]">
        <div className="space-y-2">
          <Cover seed={7} stills={stills} className="aspect-video rounded-lg" />
          <p className="text-[11px] text-white/40">new_video_0412.mp4</p>
        </div>
        <div className="space-y-2.5">
          <p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.15em] text-[#ff8cc6]">
            <Sparkles className="size-3" /> Match found · 98%
          </p>
          <div className="flex items-center justify-between border-b border-white/[0.06] pb-2">
            <span className="text-[11px] text-white/45">Cast</span>
            <span className="flex -space-x-1.5">
              {[0, 1, 2].map((i) => (
                <Cover key={i} seed={50 + i} stills={stills} className="size-6 rounded-full ring-2 ring-[#0b0810]" />
              ))}
            </span>
          </div>
          {[["Studio", "Matched"], ["Released", "12 Mar 2024"], ["Series", "Season 2 · Ep 4"]].map(([k, v]) => (
            <div key={k} className="flex items-center justify-between border-b border-white/[0.06] pb-2 text-[11px]">
              <span className="text-white/45">{k}</span>
              <span className="font-medium">{v}</span>
            </div>
          ))}
          <div className="flex gap-2 pt-1">
            <span className="flex h-7 items-center gap-1.5 rounded-full bg-white px-3.5 text-[11px] font-semibold text-black">
              <Check className="size-3" strokeWidth={3} /> Approve
            </span>
            <span className="flex h-7 items-center rounded-full bg-white/10 px-3.5 text-[11px]">Not this</span>
          </div>
        </div>
      </div>
    </div>
  );
}

function PlayerView({ stills }: { stills: string[] }) {
  return (
    <Cover seed={21} stills={stills} className="aspect-[16/10]">
      <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-transparent to-black/30" />
      <span className="absolute left-1/2 top-1/2 flex size-14 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white/20 backdrop-blur">
        <Play className="size-6 translate-x-0.5 fill-white" />
      </span>
      <span className="absolute right-4 top-4 flex items-center gap-1.5 rounded-full bg-black/50 px-3 py-1 text-[10px] backdrop-blur">
        <ListVideo className="size-3" /> Up next · 3
      </span>
      <div className="absolute inset-x-5 bottom-4 space-y-2.5">
        <div className="relative h-1 rounded-full bg-white/25">
          <div className="absolute inset-y-0 left-0 w-[58%] rounded-full bg-gradient-to-r from-[#ff2d95] to-[#b026ff]" />
          {[22, 47, 74].map((at) => (
            <span key={at} className="absolute -top-1 h-3 w-0.5 rounded bg-white/80" style={{ left: `${at}%` }} />
          ))}
        </div>
        <div className="flex items-center justify-between text-[10px] text-white/75">
          <span className="flex items-center gap-2"><Play className="size-3 fill-current" /> 24:10 / 41:32</span>
          <span className="flex items-center gap-1"><Scissors className="size-3" /> 3 best bits</span>
        </div>
      </div>
    </Cover>
  );
}

function FeedView({ stills }: { stills: string[] }) {
  const days = [["Today", 2], ["Tomorrow", 1], ["Fri 20", 2]] as const;
  let seed = 60;
  return (
    <div>
      <ViewBar current="Feed" />
      <div className="space-y-4 p-4">
        {days.map(([day, n]) => (
          <div key={day}>
            <p className="mb-2 text-[10px] font-semibold uppercase tracking-[0.2em] text-white/40">{day}</p>
            <div className="space-y-2">
              {Array.from({ length: n }, () => {
                const s = seed++;
                return (
                  <div key={s} className="flex items-center gap-3">
                    <Cover seed={s} stills={stills} className="aspect-video w-24 rounded-md" />
                    <div className="flex-1 space-y-1.5">
                      <div className="h-2 w-3/4 rounded-full bg-white/60" />
                      <div className="h-1.5 w-1/3 rounded-full bg-white/25" />
                    </div>
                    <span className="rounded-full bg-[#ff2d95]/15 px-2 py-0.5 text-[9px] font-semibold text-[#ff8cc6]">New</span>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function TiersView({ stills }: { stills: string[] }) {
  const tiers = [
    ["S", "#ff2d95", 4],
    ["A", "#b026ff", 5],
    ["B", "#2d6bff", 3],
    ["C", "#f97316", 2],
  ] as const;
  let seed = 80;
  return (
    <div>
      <ViewBar current="Home" />
      <div className="space-y-2 p-4">
        {tiers.map(([tier, color, n]) => (
          <div key={tier} className="flex items-center gap-3 rounded-xl bg-white/[0.03] p-2">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-lg text-lg font-black" style={{ background: color }}>
              {tier}
            </span>
            <div className="flex gap-2">
              {Array.from({ length: n }, () => {
                const s = seed++;
                return <Cover key={s} seed={s} stills={stills} className="size-10 rounded-full ring-2 ring-white/10" />;
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Discreet mode, shown: the covers blur and clear on their own. */
function DiscreetView({ stills }: { stills: string[] }) {
  return (
    <div className="p-5">
      <div className="mb-3 flex items-center justify-between">
        <p className="text-sm font-semibold">Keep watching</p>
        <span className="flex items-center gap-2 rounded-full bg-white/5 px-3 py-1 text-[11px] text-white/70">
          <EyeOff className="size-3" /> Discreet
          <span className="relative h-3.5 w-6 rounded-full bg-[#ff2d95]/80">
            <span className="landing-toggle absolute top-0.5 size-2.5 rounded-full bg-white" />
          </span>
        </span>
      </div>
      <div className="grid grid-cols-2 gap-2.5">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="space-y-1.5">
            <Cover seed={90 + i} stills={stills} className="landing-discreet aspect-video rounded-lg" />
            <div className="landing-discreet h-1.5 w-2/3 rounded-full bg-white/25" />
          </div>
        ))}
      </div>
    </div>
  );
}
