// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  Keyboard,
  Crown,
  EyeOff,
  Fingerprint,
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
  Tv,
  UserRound,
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
  /** Two notes floating beside the screen, pointing out what's special here. */
  callouts: [Callout, Callout];
  view: React.ComponentType<{ stills: string[] }>;
};

const CHAPTERS: Chapter[] = [
  {
    key: "home",
    label: "Home",
    light: ["#ff2d95", "#7a1fff"],
    kicker: "A world of your own",
    title: ["Feed your desires.", "Own your fantasies."],
    body: "It finds every video on your drive, fills in who and what they are, and gives you a beautiful place to watch them, on your server and nowhere else.",
    callouts: [{ icon: Play, text: "Picks up at 24:10" }, { icon: Sparkles, text: "3 new from people you follow" }],
    view: HomeView,
  },
  {
    key: "folders",
    label: "Folders",
    light: ["#ff7a45", "#ff2d95"],
    kicker: "01 / Your obsessions",
    title: ["Every fantasy deserves", "its own collection."],
    body: "Some tastes are impossible to outgrow. Create a place for every obsession and arrange it exactly to your liking.",
    callouts: [{ icon: Sparkles, text: "4 new this week" }, { icon: Shuffle, text: "Shuffle a whole folder" }],
    view: FoldersView,
  },
  {
    key: "inbox",
    label: "Inbox",
    light: ["#00c6ff", "#b026ff"],
    kicker: "02 / The faces you remember",
    title: ["Some faces are", "simply unforgettable."],
    body: "The performers, studios, and scenes that keep finding their way back into your thoughts. Every name and detail, right where you need it.",
    callouts: [{ icon: Sparkles, text: "Matched in seconds" }, { icon: Check, text: "Cast and date filled in" }],
    view: InboxView,
  },
  {
    key: "player",
    label: "Player",
    light: ["#2d6bff", "#ff2d95"],
    kicker: "03 / Give in to the moment",
    title: ["Pick up where", "the pleasure stopped."],
    body: "No losing that moment. Your player remembers where you left off, so you can get straight back to what you came for.",
    callouts: [{ icon: Play, text: "Resumes on every screen" }, { icon: Scissors, text: "3 best bits marked" }],
    view: PlayerView,
  },
  {
    key: "feed",
    label: "Feed",
    light: ["#b026ff", "#ff7a45"],
    kicker: "04 / New temptations",
    title: ["There's always something", "worth coming back for."],
    body: "A new release. Someone who catches your eye. Keep up with the performers and studios that deserve your attention.",
    callouts: [{ icon: Sparkles, text: "5 releases this week" }, { icon: Heart, text: "Following 24" }],
    view: FeedView,
  },
  {
    key: "tiers",
    label: "Tiers",
    light: ["#f97316", "#7c3aed"],
    kicker: "05 / Your favourites",
    title: ["Confess your favourites.", "Rank your desires."],
    body: "Not every favourite is created equal. Put your obsessions in order and celebrate the scenes that stay on your mind.",
    callouts: [{ icon: Crown, text: "Drag to rank" }, { icon: Sparkles, text: "Suggestions from your taste" }],
    view: TiersView,
  },
  {
    key: "private",
    label: "Private",
    light: ["#5b21b6", "#ec4899"],
    kicker: "06 / Behind closed doors",
    title: ["Some pleasures are better", "kept private."],
    body: "Keep certain favourites behind closed doors, away from curious eyes. What you enjoy is your business. Nobody else's.",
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
  // A new server has no account yet: its way in is setup, not sign-in.
  const signIn = setup ? "Set up Arc Light" : "Sign in";
  const scroller = useRef<HTMLDivElement>(null);
  const [scrolled, setScrolled] = useState(false);

  // Scrolling sets two numbers on the page for CSS to use, without a render:
  // --progress (0 → 1 down the page, the bar under the top bar) and --hero
  // (0 → 1 over the first screenful, the hero's screen standing up).
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    let frame = 0;
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const top = el.scrollTop;
        const room = el.scrollHeight - el.clientHeight;
        el.style.setProperty("--progress", String(room > 0 ? top / room : 0));
        el.style.setProperty("--hero", String(Math.min(top / (el.clientHeight * 0.6), 1)));
        setScrolled(top > 20);
      });
    };
    onScroll();
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener("scroll", onScroll);
    };
  }, []);

  // Which section is under the top bar, for the link that leads to it.
  const [active, setActive] = useState<string | null>(null);
  useEffect(() => {
    const root = scroller.current;
    if (!root || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) setActive(e.target.id);
          else setActive((current) => (current === e.target.id ? null : current));
        }
      },
      // A band just under the top bar: whatever section crosses it is "here".
      { root, rootMargin: "-80px 0px -60% 0px" },
    );
    for (const [, id] of SECTIONS) {
      const el = root.querySelector(`#${id}`);
      if (el) io.observe(el);
    }
    return () => io.disconnect();
  }, []);

  const goTo = (id: string) => scroller.current?.querySelector(`#${id}`)?.scrollIntoView({ behavior: "smooth" });
  const [hero, ...features] = CHAPTERS;

  return (
    <div ref={scroller} className="keep-dark fixed inset-0 overflow-y-auto overflow-x-hidden scroll-smooth bg-[#09090b] text-zinc-100 antialiased selection:bg-[#ff2d95]/40">
      <header
        className={cn(
          "sticky top-0 z-30 transition-[background-color,box-shadow,backdrop-filter] duration-300",
          scrolled ? "bg-[#09090b]/75 shadow-[0_1px_0_rgb(255_255_255/0.06)] backdrop-blur-xl" : "",
        )}
      >
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-6">
          <button
            type="button"
            onClick={() => scroller.current?.scrollTo({ top: 0, behavior: "smooth" })}
            aria-label="Back to top"
            className={cn("shrink-0 rounded-md transition-opacity hover:opacity-80", focusRing)}
          >
            <BrandLogo size="nav" tagline={false} />
          </button>
          <nav className="flex items-center gap-7">
            {/* The links only move down the page; the one way in is the button. */}
            {SECTIONS.map(([label, id]) => (
              <button
                key={id}
                type="button"
                onClick={() => goTo(id)}
                aria-current={active === id ? "location" : undefined}
                className={cn(navLink, "hidden md:block", active === id && "text-white after:scale-x-100 after:bg-[#ff5fae]", focusRing)}
              >
                {label}
              </button>
            ))}
            {/* A glass pill ringed in the brand's light; the light fills it on hover. */}
            <button
              type="button"
              onClick={onEnter}
              className={cn(
                "group relative isolate flex items-center gap-2 whitespace-nowrap rounded-full p-px text-sm font-medium text-white transition-[transform,box-shadow] duration-300 hover:shadow-[0_0_28px_-6px_rgb(255_45_149/0.75)] active:scale-[0.97]",
                focusRing,
              )}
            >
              <span aria-hidden className="brand-flow absolute inset-0 -z-10 rounded-full" />
              <span className="relative isolate flex items-center overflow-hidden rounded-full bg-[#0d0d10]/90 px-4 py-1.5 backdrop-blur">
                <span aria-hidden className="absolute inset-0 -z-10 bg-gradient-to-r from-[#ff2d95] to-[#7a1fff] opacity-0 transition-opacity duration-300 group-hover:opacity-100" />
                {signIn}
              </span>
            </button>
          </nav>
        </div>
        {/* How far down the page you are: a hairline of the brand's light. */}
        <div
          aria-hidden
          className={cn(
            "absolute inset-x-0 bottom-0 h-px origin-left bg-gradient-to-r from-[#ff2d95] via-[#b026ff] to-[#7a1fff] transition-opacity duration-300",
            scrolled ? "opacity-100" : "opacity-0",
          )}
          style={{ transform: "scaleX(var(--progress, 0))" }}
        />
      </header>

      {/* Hero: the promise in one line, and the app under it. */}
      <section className="relative isolate">
        <div aria-hidden className="pointer-events-none absolute inset-x-0 -top-16 -z-10 h-[760px] overflow-hidden">
          <div className="landing-blob absolute left-[12%] top-[-140px] h-[460px] w-[46%] rounded-full bg-[#ff2d95]/[0.16] blur-[110px]" />
          <div className="landing-blob absolute right-[10%] top-[-60px] h-[420px] w-[40%] rounded-full bg-[#7a1fff]/[0.14] blur-[110px] [animation-delay:-11s]" />
          {/* A faint grid, fading out, so the dark has some depth to it. */}
          <div className="absolute inset-0 bg-[linear-gradient(rgb(255_255_255/0.035)_1px,transparent_1px),linear-gradient(90deg,rgb(255_255_255/0.035)_1px,transparent_1px)] bg-[size:64px_64px] [mask-image:radial-gradient(ellipse_60%_55%_at_50%_0%,black,transparent)]" />
        </div>
        <div className="mx-auto max-w-7xl px-6 pt-20 text-center md:pt-32">
          <p className="landing-rise inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.03] px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.2em] text-zinc-400 backdrop-blur">
            <span className="relative flex size-1.5">
              <span className="absolute inset-0 animate-ping rounded-full bg-[#ff2d95] opacity-75 motion-reduce:animate-none" />
              <span className="relative size-1.5 rounded-full bg-[#ff2d95]" />
            </span>
            {hero.kicker}
          </p>
          {/* One line from a tablet up, sized to the window so it always fits;
              a phone is too narrow, so there it wraps between the sentences. */}
          <h1 className="mt-6 text-balance text-4xl font-semibold leading-[1.1] tracking-[-0.04em] md:whitespace-nowrap md:text-[clamp(2.25rem,3.6vw,3.75rem)]">
            {/* Read as one sentence; the animated words are only for the eye. */}
            <span className="sr-only">{`${hero.title[0]} ${hero.title[1]}`}</span>
            <span aria-hidden>
              <Words text={hero.title[0]} />{" "}
              <Words text={hero.title[1]} from={hero.title[0].split(" ").length} className="brand-flow bg-clip-text pb-1 text-transparent" />
            </span>
          </h1>
          <p className="landing-rise mx-auto mt-2 max-w-xl text-pretty text-base leading-relaxed text-zinc-400 [animation-delay:100ms] md:max-w-none md:whitespace-nowrap lg:text-lg">
            A private world for every craving, every obsession, and every pleasure worth keeping.
          </p>
          <div className="landing-rise mt-10 flex flex-wrap justify-center gap-3 [animation-delay:180ms]">
            <PrimaryButton onClick={onEnter}>Enter Your World</PrimaryButton>
            <button
              type="button"
              onClick={() => goTo("explore")}
              className={cn(
                "group flex h-11 items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.02] px-6 text-sm font-medium text-zinc-300 transition-[border-color,color,background-color,transform] duration-200 hover:border-white/25 hover:bg-white/[0.05] hover:text-white active:scale-[0.97]",
                focusRing,
              )}
            >
              Explore the Experience <ChevronDown className="size-4 transition-transform duration-300 group-hover:translate-y-0.5" />
            </button>
          </div>
        </div>

        <div className="landing-rise mx-auto mt-16 max-w-5xl px-6 [animation-delay:260ms] md:mt-20">
          <div className="landing-tilt">
            <Screen chapter={hero} stills={stills} />
          </div>
        </div>
      </section>

      {/* How it works: three steps. */}
      <section id="explore" className="mx-auto max-w-6xl scroll-mt-16 px-6 pt-28 md:pt-36">
        <Seen className="mx-auto max-w-2xl text-center">
          <Eyebrow>Three steps to indulgence</Eyebrow>
          <h2 className={sectionTitle}>
            <Lines lines={["Less searching.", "More satisfying."]} />
          </h2>
        </Seen>
        <Steps />
      </section>

      {/* Features: one quiet row each, words beside the part of the app. */}
      <section id="features" className="mx-auto max-w-6xl scroll-mt-16 px-6 pt-32 md:pt-40">
        <Seen className="mx-auto max-w-2xl text-center">
          <Eyebrow>Made for your private pleasures</Eyebrow>
          <h2 className={sectionTitle}>
            <Lines lines={["Everything you desire.", "Nothing you need to hide."]} />
          </h2>
          <p className="mx-auto mt-5 max-w-xl text-pretty leading-relaxed text-zinc-400">
            Your favourite scenes. Your favourite faces. Your personal collection of guilty pleasures. Everything
            belongs here, exactly where you want it.
          </p>
        </Seen>
        <div className="mt-20 space-y-28 md:mt-28 md:space-y-36">
          {features.map((c, i) => (
            <FeatureRow key={c.key} chapter={c} flip={i % 2 === 1} stills={stills} />
          ))}
        </div>
      </section>

      {/* The rest of the app, smaller: a grid of cards, each moving a little. */}
      <section className="mx-auto max-w-6xl px-6 pt-32 md:pt-44">
        <Seen className="mx-auto max-w-2xl text-center">
          <Eyebrow>The art of indulgence</Eyebrow>
          <h2 className={sectionTitle}>
            <Lines lines={["Every detail. Every desire.", "Considered."]} />
          </h2>
        </Seen>
        <Bento stills={stills} />
      </section>

      {/* No distractions: the shortcuts, pressed one after another. */}
      <section className="mx-auto max-w-6xl px-6 pt-32 md:pt-44">
        <div className="grid items-center gap-10 md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] md:gap-16 lg:gap-20">
          <Seen className="min-w-0">
            <Eyebrow className="flex items-center gap-2">
              <Keyboard className="size-4" /> No distractions
            </Eyebrow>
            <h3 className={rowTitle}>
              Hands on the keys. <span className="text-zinc-500 md:block">Mind on the pleasure.</span>
            </h3>
            <p className="mt-4 max-w-md leading-relaxed text-zinc-400">
              Every interruption breaks the mood. Control playback and move through your library with simple
              shortcuts.
            </p>
          </Seen>
          <Seen delay={120} className="min-w-0">
            <Shortcuts />
          </Seen>
        </div>
      </section>

      {/* Privacy, in three plain lines. */}
      <section id="privacy" className="mx-auto mt-32 max-w-6xl scroll-mt-24 px-6 md:mt-44">
        <div className="grid gap-px overflow-hidden border-y border-white/[0.06] md:grid-cols-3">
          {PROMISES.map(({ icon: Icon, title, text }, i) => (
            <Seen
              key={title}
              delay={i * 100}
              className="group py-10 md:px-8 md:first:pl-0 md:[&:not(:first-child)]:border-l md:[&:not(:first-child)]:border-white/[0.06]"
            >
              <span className="flex size-10 items-center justify-center rounded-xl bg-[#ff2d95]/10 ring-1 ring-inset ring-[#ff2d95]/20 transition-[transform,background-color] duration-300 group-hover:-translate-y-0.5 group-hover:bg-[#ff2d95]/15">
                <Icon className="size-[18px] text-[#ff5fae]" />
              </span>
              <p className="mt-5 font-medium">{title}</p>
              <p className="mt-1.5 text-sm leading-relaxed text-zinc-400">{text}</p>
            </Seen>
          ))}
        </div>
      </section>

      {/* The way in. */}
      <section className="relative isolate px-6 py-32 text-center md:py-40">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 bottom-0 -z-10 h-full"
          style={{ background: "radial-gradient(ellipse 45% 55% at 50% 100%, rgb(176 38 255 / 0.12), transparent 70%)" }}
        />
        <Seen>
          <Eyebrow>Close the door. Enter your world.</Eyebrow>
          <h2 className="mt-4 text-balance text-4xl font-semibold tracking-[-0.03em] md:text-[clamp(2.25rem,3.4vw,3.5rem)]">Your desires are waiting.</h2>
          <p className="mx-auto mt-5 max-w-md text-pretty text-zinc-400">
            Your favourites. Your fantasies. Your private collection. Everything you've been looking for, gathered in
            one place.
          </p>
          <div className="mt-9 flex justify-center">
            <PrimaryButton onClick={onEnter}>Enter Your Private World</PrimaryButton>
          </div>
          <p className="mt-6 text-xs text-zinc-500">What happens in your library stays yours.</p>
        </Seen>
      </section>

      <footer className="border-t border-white/[0.06]">
        <div className="mx-auto flex max-w-6xl flex-col gap-8 px-6 py-12 md:flex-row md:items-start md:justify-between">
          <div className="space-y-3">
            <BrandLogo size="nav" tagline={false} />
            <p className="max-w-xs text-sm text-zinc-500">A private space for your pleasures and passions.</p>
          </div>
          <nav className="flex flex-wrap gap-x-7 gap-y-3 text-sm">
            {SECTIONS.map(([label, id]) => (
              <button key={id} type="button" onClick={() => goTo(id)} className={cn(footLink, focusRing)}>
                {label}
              </button>
            ))}
            <button type="button" onClick={onEnter} className={cn(footLink, focusRing)}>
              {signIn}
            </button>
          </nav>
        </div>
        <div className="border-t border-white/[0.04]">
          <p className="mx-auto flex max-w-6xl items-center gap-1.5 px-6 py-6 text-xs text-zinc-600">
            <Lock className="size-3" /> For your eyes. For your pleasure. For you.
          </p>
        </div>
      </footer>
    </div>
  );
}

/**
 * A line set word by word: each rises out of a blur a beat after the one
 * before. `from` carries the count on from an earlier line, so two lines
 * read as one sentence arriving.
 */
function Words({ text, from = 0, className }: { text: string; from?: number; className?: string }) {
  const words = text.split(" ");
  return (
    <>
      {words.map((word, i) => (
        <span key={i}>
          <span className={cn("landing-word inline-block", className)} style={{ ["--w" as string]: from + i }}>
            {word}
          </span>
          {i < words.length - 1 && " "}
        </span>
      ))}
    </>
  );
}

/*
 * The type scale, largest first: the hero (h1), the closing line, section
 * headings, then each row's title. Sizes follow the window between a floor
 * and a ceiling, so the order holds at every width.
 */
const sectionTitle =
  "mt-3 text-balance text-3xl font-semibold leading-[1.15] tracking-[-0.03em] md:text-[clamp(1.75rem,2.9vw,2.75rem)]";
const rowTitle =
  "mt-3 text-balance text-[1.75rem] font-semibold leading-[1.15] tracking-[-0.03em] md:text-[clamp(1.5rem,2.3vw,2.25rem)]";

/** A heading set one line per phrase from a tablet up; a phone wraps it freely. */
function Lines({ lines }: { lines: string[] }) {
  return (
    <>
      {lines.map((line, i) => (
        <span key={line} className="md:block">
          {line}
          {i < lines.length - 1 && " "}
        </span>
      ))}
    </>
  );
}

/** Where the top bar and the footer can take you. */
const SECTIONS = [
  ["Explore", "explore"],
  ["Features", "features"],
  ["Privacy", "privacy"],
] as const;

/** A section's small label above its heading. */
function Eyebrow({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <p className={cn("text-xs font-semibold uppercase tracking-[0.2em] text-[#ff5fae]", className)}>{children}</p>
  );
}

const footLink = "rounded-sm text-zinc-500 transition-colors hover:text-white";

/** A visible ring for the keyboard only, in the brand's pink. */
const focusRing =
  "outline-none focus-visible:ring-2 focus-visible:ring-[#ff5fae] focus-visible:ring-offset-2 focus-visible:ring-offset-[#09090b]";

/** A top-bar link: a hairline draws under it on hover. */
const navLink =
  "relative rounded-sm text-sm text-zinc-400 transition-colors hover:text-white sm:block after:absolute after:-bottom-1 after:left-0 after:h-px after:w-full after:origin-left after:scale-x-0 after:bg-white/50 after:transition-transform after:duration-300 hover:after:scale-x-100";

/** The white way in: lifts, glows pink, and a band of light crosses it. */
function PrimaryButton({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "landing-sheen group relative flex h-11 items-center gap-2 overflow-hidden rounded-full bg-white px-6 text-sm font-medium text-black transition-[background-color,transform,box-shadow] duration-200 hover:-translate-y-px hover:bg-zinc-100 hover:shadow-[0_8px_32px_-8px_rgb(255_45_149/0.65)] active:translate-y-0 active:scale-[0.97]",
        focusRing,
      )}
    >
      {children}
      <ArrowUpRight className="size-4 transition-transform duration-300 group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
    </button>
  );
}

const PROMISES = [
  { icon: Lock, title: "Your secret stays yours.", text: "Your collection is personal. Keep it that way." },
  { icon: EyeOff, title: "No audience. No judgement.", text: "A private experience without public profiles or unwanted attention." },
  { icon: Fingerprint, title: "Your desires. Your control.", text: "Your library, your boundaries, your rules." },
];

/** One feature: kicker, a two-line title, a line or two, and its screen. */
function FeatureRow({ chapter, flip, stills }: { chapter: Chapter; flip: boolean; stills: string[] }) {
  return (
    <div
      className={cn(
        "grid items-center gap-10 md:gap-16 lg:gap-20",
        // Words in the narrow column and the screen in the wide one, whichever side each is on.
        flip ? "md:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]" : "md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]",
      )}
    >
      <Seen className={cn("min-w-0", flip && "md:order-2")}>
        <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.2em] text-[#ff5fae]">
          <span aria-hidden className="h-px w-5 rounded-full" style={{ background: `linear-gradient(90deg, ${chapter.light[0]}, ${chapter.light[1]})` }} />
          {chapter.kicker}
        </p>
        <h3 className={rowTitle}>
          {chapter.title[0]} <span className="text-zinc-500 md:block">{chapter.title[1]}</span>
        </h3>
        <p className="mt-4 max-w-md leading-relaxed text-zinc-400">{chapter.body}</p>
      </Seen>
      <Seen delay={120} className={cn("min-w-0", flip && "md:order-1")}>
        <Screen chapter={chapter} stills={stills} />
      </Seen>
    </div>
  );
}

/**
 * The app's screen, drawn sharp and scaled to its column: lit from behind in
 * the chapter's colours, lifting a little on hover, with its two notes
 * floating at the corners on a wide screen.
 */
function Screen({ chapter, stills }: { chapter: Chapter; stills: string[] }) {
  const View = chapter.view;
  const [a, b] = chapter.light;
  return (
    <div className="group relative isolate">
      <div
        aria-hidden
        className="pointer-events-none absolute -inset-x-6 -inset-y-8 -z-10 opacity-40 blur-3xl transition-opacity duration-700 group-hover:opacity-70"
        style={{ background: `radial-gradient(closest-side, ${a}33, ${b}1f 55%, transparent)` }}
      />
      <div className="transition-transform duration-500 ease-out group-hover:-translate-y-1">
        <Fit>
          <div className="relative overflow-hidden rounded-xl bg-[#0f0f12] shadow-[0_0_0_1px_rgb(255_255_255/0.08),0_40px_100px_-30px_rgb(0_0_0/0.9)] transition-shadow duration-500 group-hover:shadow-[0_0_0_1px_rgb(255_255_255/0.14),0_50px_120px_-30px_rgb(0_0_0/0.95)]">
            {/* A hairline of light along the top edge, like glass. */}
            <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 z-10 h-px bg-gradient-to-r from-transparent via-white/25 to-transparent" />
            <View stills={stills} />
          </div>
        </Fit>
      </div>
      {chapter.callouts.map(({ icon: Icon, text }, i) => (
        <span
          key={text}
          aria-hidden
          className={cn(
            "landing-callout pointer-events-none absolute z-10 hidden items-center gap-2 whitespace-nowrap rounded-full border border-white/10 bg-[#141418]/85 py-1.5 pl-1.5 pr-3.5 text-xs font-medium text-zinc-200 shadow-[0_12px_32px_-10px_rgb(0_0_0/0.9)] backdrop-blur-md lg:flex",
            i === 0 ? "-left-4 top-[16%]" : "-right-4 bottom-[14%]",
          )}
          style={{ ["--delay" as string]: `${700 + i * 180}ms` }}
        >
          <span className="flex size-6 items-center justify-center rounded-full" style={{ background: `linear-gradient(135deg, ${a}, ${b})` }}>
            <Icon className="size-3 text-white" />
          </span>
          {text}
        </span>
      ))}
    </div>
  );
}

/** Rises into place the first time it scrolls into view. */
function Seen({ className, delay = 0, children }: { className?: string; delay?: number; children: React.ReactNode }) {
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
      // A little before it's fully on screen, so it's moving as you arrive.
      { threshold: 0.15, rootMargin: "0px 0px -8% 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [shown]);
  return (
    <div
      ref={ref}
      className={cn(shown ? "landing-rise" : "opacity-0", className)}
      style={delay ? { animationDelay: `${delay}ms` } : undefined}
    >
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

/* ── The newer sections: strip, steps and the small things ───────────── */

const STEPS = [
  { icon: FolderOpen, title: "Bring your desires together", text: "Connect your library and bring everything you love into one place." },
  { icon: Sparkles, title: "Arrange your fantasies", text: "Organise your favourites, discover familiar faces, and create a collection that feels unmistakably yours." },
  { icon: Play, title: "Give in to the moment", text: "Find what you're craving. Press play. Let the outside world wait." },
];

/** Three numbered steps on a line of light that draws itself in. */
function Steps() {
  return (
    <Seen className="relative mt-16 md:mt-20">
      {/* The line joining the steps, drawn left to right as they arrive. */}
      <div aria-hidden className="absolute left-[16.6%] right-[16.6%] top-7 hidden h-px bg-white/[0.06] md:block">
        <div className="landing-draw h-full origin-left bg-gradient-to-r from-[#ff2d95] via-[#b026ff] to-[#7a1fff]" />
      </div>
      <ol className="grid gap-12 md:grid-cols-3 md:gap-8">
        {STEPS.map(({ icon: Icon, title, text }, i) => (
          <li key={title} className="landing-point relative text-center" style={{ ["--i" as string]: i * 3 }}>
            <span className="group relative mx-auto flex size-14 items-center justify-center rounded-2xl border border-white/10 bg-[#111114] shadow-[0_0_40px_-12px_rgb(255_45_149/0.5)] transition-transform duration-300 hover:-translate-y-1 hover:rotate-3">
              <Icon className="size-5 text-[#ff5fae]" />
              <span className="absolute -right-2.5 -top-2.5 flex h-6 min-w-6 items-center justify-center rounded-full bg-white px-1 text-[10px] font-bold text-black">{String(i + 1).padStart(2, "0")}</span>
            </span>
            <p className="mt-6 font-medium">{title}</p>
            <p className="mx-auto mt-2 max-w-xs text-sm leading-relaxed text-zinc-400">{text}</p>
          </li>
        ))}
      </ol>
    </Seen>
  );
}

/**
 * A card that a soft light follows the pointer across. The light is two CSS
 * variables set on move, so following it costs no renders.
 */
function Card({ className, delay, children }: { className?: string; delay: number; children: React.ReactNode }) {
  return (
    <Seen delay={delay} className={cn("min-w-0", className)}>
      <div
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          e.currentTarget.style.setProperty("--x", `${e.clientX - r.left}px`);
          e.currentTarget.style.setProperty("--y", `${e.clientY - r.top}px`);
        }}
        className="landing-card group relative flex h-full flex-col overflow-hidden rounded-2xl border border-white/[0.07] bg-[#0f0f12] p-6 transition-[border-color,transform] duration-300 hover:-translate-y-0.5 hover:border-white/15"
      >
        {children}
      </div>
    </Seen>
  );
}

function CardText({ icon: Icon, title, text }: { icon: typeof Play; title: string; text: string }) {
  return (
    <div className="relative mt-auto pt-6">
      <p className="flex items-center gap-2 font-medium">
        <Icon className="size-4 text-[#ff5fae]" /> {title}
      </p>
      <p className="mt-1.5 text-sm leading-relaxed text-zinc-400">{text}</p>
    </div>
  );
}

/** Whether the visitor asked for less motion; the timed swaps then hold still. */
function useCalm() {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

/** Counts up every `ms`, from the moment it's on screen; still if motion is reduced. */
function useTick(ms: number) {
  const calm = useCalm();
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (calm) return;
    const id = window.setInterval(() => setTick((t) => t + 1), ms);
    return () => window.clearInterval(id);
  }, [ms, calm]);
  return tick;
}

function Bento({ stills }: { stills: string[] }) {
  return (
    <div className="mt-16 grid gap-4 md:mt-20 md:grid-cols-3">
      <Card className="md:col-span-2" delay={0}>
        <SearchDemo stills={stills} />
        <CardText icon={Search} title="Find your next fixation" text="Search your collection for the faces, scenes, and performers you're craving." />
      </Card>
      <Card delay={100}>
        <WantedDemo stills={stills} />
        <CardText icon={Heart} title="Follow your favourites" text="Keep the performers and studios you love within reach." />
      </Card>
      <Card delay={0}>
        <PerformerDemo stills={stills} />
        <CardText icon={UserRound} title="Know what you love" text="Explore profiles and details that bring your collection to life." />
      </Card>
      <Card delay={100}>
        <ProfilesDemo />
        <CardText icon={FolderOpen} title="Make it personal" text="Build collections around your tastes, moods, and fantasies." />
      </Card>
      <Card delay={200}>
        <ChannelsDemo stills={stills} />
        <CardText icon={Tv} title="Stay immersed" text="A dark, distraction-free experience that puts your collection in the spotlight." />
      </Card>
    </div>
  );
}

const QUERIES = ["anna", "beach", "season 2"];

/** The search box typing a query, and results landing under it. */
function SearchDemo({ stills }: { stills: string[] }) {
  const tick = useTick(3600);
  const query = QUERIES[tick % QUERIES.length];
  return (
    <div className="relative rounded-xl border border-white/[0.08] bg-[#141418] p-3 shadow-[0_20px_50px_-20px_rgb(0_0_0/0.9)]">
      <div className="flex items-center gap-2.5 rounded-lg bg-white/[0.04] px-3 py-2.5 text-sm">
        <Search className="size-4 text-zinc-500" />
        <span key={tick} className="landing-type overflow-hidden whitespace-nowrap font-mono text-zinc-100" style={{ ["--n" as string]: query.length }}>
          {query}
        </span>
        <span className="landing-caret -ml-2 h-4 w-px bg-[#ff5fae]" />
        <kbd className="ml-auto rounded border border-white/10 px-1.5 py-0.5 font-sans text-[10px] text-zinc-500">⌘K</kbd>
      </div>
      <div key={`r${tick}`} className="landing-rise mt-2 space-y-1 [animation-delay:900ms]">
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex items-center gap-3 rounded-lg px-2 py-1.5 first:bg-white/[0.05]">
            <Cover seed={tick * 3 + i + 100} stills={stills} className={i === 0 ? "size-8 rounded-full" : "h-8 w-14 rounded-md"} />
            <div className="flex-1 space-y-1.5">
              <div className="h-2 rounded-full bg-white/50" style={{ width: `${55 - i * 12}%` }} />
              <div className="h-1.5 w-1/4 rounded-full bg-white/20" />
            </div>
            <span className="text-[10px] text-zinc-500">{["Performer", "Scene", "Scene"][i]}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** A little set changing channel: a burst of static, then the next picture. */
function ChannelsDemo({ stills }: { stills: string[] }) {
  const tick = useTick(3200);
  return (
    <div className="relative overflow-hidden rounded-xl border border-white/[0.08] shadow-[0_20px_50px_-20px_rgb(0_0_0/0.9)]">
      <Cover key={tick} seed={110 + tick} stills={stills} className="aspect-video">
        <div className="absolute inset-0 bg-gradient-to-t from-black/70 to-transparent" />
        <span className="absolute left-3 top-3 font-mono text-sm font-bold text-[#7dffb0] [text-shadow:0_0_8px_rgb(125_255_176/0.7)]">
          CH {String((tick % 9) + 2).padStart(2, "0")}
        </span>
        <span className="absolute bottom-3 left-3 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider">
          <span className="size-1.5 animate-pulse rounded-full bg-red-500" /> Live
        </span>
      </Cover>
      <div key={`s${tick}`} aria-hidden className="channel-static landing-static absolute inset-0 mix-blend-screen" />
    </div>
  );
}

const PEOPLE = [
  ["A", "#ff2d95"],
  ["M", "#7a1fff"],
  ["R", "#00c6ff"],
  ["+", "#3f3f46"],
] as const;

/** "Who's watching?": the faces, bobbing gently, one lit at a time. */
function ProfilesDemo() {
  const tick = useTick(1600);
  return (
    <div className="flex flex-1 items-center justify-center gap-3 py-6">
      {PEOPLE.map(([letter, color], i) => (
        // The bob and the lift are on separate elements: both are transforms.
        <span key={letter} className="landing-bob" style={{ ["--i" as string]: i }}>
          <span
            className={cn(
              "flex size-12 items-center justify-center rounded-2xl text-lg font-semibold ring-2 transition-[box-shadow,transform] duration-500",
              tick % 3 === i ? "scale-110 ring-white/80" : "ring-transparent",
            )}
            style={{ background: color, boxShadow: tick % 3 === i ? `0 0 30px -4px ${color}` : undefined }}
          >
            {letter}
          </span>
        </span>
      ))}
    </div>
  );
}

/** A short list of missing scenes, a band of light passing down it. */
function WantedDemo({ stills }: { stills: string[] }) {
  return (
    <div className="space-y-2">
      {[0, 1, 2].map((i) => (
        <div key={i} className="landing-shimmer relative flex items-center gap-3 overflow-hidden rounded-lg bg-white/[0.03] p-2" style={{ ["--i" as string]: i }}>
          <Cover seed={120 + i} stills={stills} className="aspect-video w-14 rounded-md" />
          <div className="flex-1 space-y-1.5">
            <div className="h-2 rounded-full bg-white/45" style={{ width: `${70 - i * 15}%` }} />
            <div className="h-1.5 w-1/3 rounded-full bg-white/20" />
          </div>
          <span className="rounded-full bg-[#ff2d95]/15 px-2 py-0.5 text-[9px] font-semibold text-[#ff8cc6]">Missing</span>
        </div>
      ))}
    </div>
  );
}

/** A performer's page in small: banner, face, name, and details landing in turn. */
function PerformerDemo({ stills }: { stills: string[] }) {
  const tick = useTick(3400);
  return (
    <div className="overflow-hidden rounded-xl border border-white/[0.08] bg-[#141418] shadow-[0_20px_50px_-20px_rgb(0_0_0/0.9)]">
      <Cover seed={140} stills={stills} className="h-14">
        <div className="absolute inset-0 bg-gradient-to-t from-[#141418] to-transparent" />
      </Cover>
      <div key={tick} className="landing-rise -mt-6 px-3 pb-3">
        <div className="flex items-end gap-2.5">
          <Cover seed={141 + (tick % 4)} stills={stills} className="size-12 rounded-full ring-2 ring-[#141418]" />
          <div className="flex-1 space-y-1.5 pb-1">
            <div className="h-2 w-2/3 rounded-full bg-white/60" />
            <div className="h-1.5 w-1/3 rounded-full bg-white/25" />
          </div>
          <Heart className="mb-1 size-4 fill-[#ff2d95] text-[#ff2d95]" />
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5">
          {["Scenes 23", "Studios 4", "Following"].map((t, i) => (
            <span key={t} className="landing-point rounded-full bg-white/[0.06] px-2 py-0.5 text-[10px] text-zinc-300" style={{ ["--i" as string]: i }}>
              {t}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ── Keyboard ──────────────────────────────────────────── */

function Key({ children, pressed = false, small = false }: { children: React.ReactNode; pressed?: boolean; small?: boolean }) {
  return (
    <kbd
      className={cn(
        "inline-flex items-center justify-center rounded-md border font-sans font-medium transition-[transform,background-color,border-color,box-shadow,color] duration-200",
        small ? "mx-0.5 h-5 min-w-5 px-1 text-[11px]" : "h-9 min-w-9 px-2.5 text-sm",
        pressed
          ? "translate-y-0.5 border-[#ff5fae]/60 bg-[#ff2d95]/20 text-white shadow-[0_0_0_1px_rgb(255_45_149/0.25),0_0_24px_-4px_rgb(255_45_149/0.6)]"
          : "border-white/10 border-b-white/20 bg-white/[0.04] text-zinc-300 shadow-[0_2px_0_rgb(255_255_255/0.06)]",
      )}
    >
      {children}
    </kbd>
  );
}

/** The app's own shortcuts (ShortcutList.tsx), a few of the best. */
const SHORTCUTS: [string[], string][] = [
  [["Space"], "Play or pause"],
  [["←", "→"], "Skip 10 seconds"],
  [["0–9"], "Jump to a tenth of the video"],
  [["F"], "Fullscreen"],
  [["⌘", "K"], "Search anywhere"],
  [["⌘", "⇧", "H"], "Discreet mode"],
  [["R"], "Something at random"],
];

/** A panel of shortcuts; one at a time its keys go down and its row lights. */
function Shortcuts() {
  const tick = useTick(1500);
  const on = tick % SHORTCUTS.length;
  return (
    <div className="relative">
      <div aria-hidden className="pointer-events-none absolute -inset-x-6 -inset-y-8 -z-10 opacity-50 blur-3xl" style={{ background: "radial-gradient(closest-side, #ff2d9530, #7a1fff1c 55%, transparent)" }} />
      <ul className="divide-y divide-white/[0.05] overflow-hidden rounded-2xl border border-white/[0.08] bg-[#0f0f12] p-2 shadow-[0_40px_100px_-30px_rgb(0_0_0/0.9)]">
        {SHORTCUTS.map(([keys, label], i) => (
          <li
            key={label}
            className={cn(
              "flex items-center justify-between gap-4 rounded-lg px-4 py-3 transition-colors duration-300",
              i === on ? "bg-white/[0.04]" : "",
            )}
          >
            <span className={cn("text-sm transition-colors duration-300", i === on ? "text-white" : "text-zinc-400")}>{label}</span>
            <span className="flex items-center gap-1.5">
              {keys.map((k) => (
                <Key key={k} pressed={i === on}>{k}</Key>
              ))}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
