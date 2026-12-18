// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useRef, useState } from "react";
import type React from "react";
import { useNavigate } from "@tanstack/react-router";
import { useAppearance } from "@/lib/appearance";
import { announceScreensaverLocking, readAutoLockPrefs, requestLockNow } from "@/lib/autoLock";
import { useDisguise } from "@/lib/disguise";
import { SCREENSAVER_START_EVENT, type ScreensaverSource } from "@/lib/screensaver";
import { backdropSize, thumbnailUrl } from "@/lib/mediaItemApi";

/**
 * A slow, drifting slideshow of posters when the app has sat idle.
 *
 * Never over playback: a video that's playing with sound is someone watching,
 * however still the mouse is. Muted clips don't count — those are hover
 * previews, which play on their own.
 *
 * Posters are ordinary <img>s, so discreet mode blurs them like every other
 * picture in the app, and the caption naming each one is `.sensitive`, so
 * "blur names" covers it too. Enter or a click opens the poster on screen;
 * anything else just wakes it. The wake input is swallowed either way, so it
 * doesn't also trigger a shortcut or click what's underneath.
 *
 * Under a disguise it shows only the clock: posters on an unattended screen
 * would undo what the disguise is for.
 *
 * Set to lock (App lock settings), it drops the unlock as it starts and puts
 * the lock screen up when woken — see lib/autoLock.ts.
 */
/** Input ignored this long after it starts, so a preview isn't dismissed by the hand leaving the button. */
const GRACE_MS = 1500;

/** The browse filters behind each "Show" choice. Favourites is 4★ and up: a heart is five. */
const SOURCE_FILTERS: Record<ScreensaverSource, string> = {
  all: "",
  favourites: "&minRating=4",
  unwatched: "&watched=false",
};

type Poster = {
  id: number;
  thumbnailFile: string | null;
  title: string;
  performers: { name: string }[];
  studio: string | null;
};

function somethingPlaying(): boolean {
  return Array.from(document.querySelectorAll("video")).some(
    (video) => !video.paused && !video.ended && !video.muted,
  );
}

export function Screensaver() {
  const {
    screensaver,
    motion,
    screensaverMinutes,
    screensaverSeconds,
    screensaverSource,
    screensaverClock,
  } = useAppearance();
  const disguised = useDisguise().id !== "none";
  const navigate = useNavigate();
  const idleMs = screensaverMinutes * 60 * 1000;
  const slideMs = screensaverSeconds * 1000;
  const startedAt = useRef(0);
  const [active, setActive] = useState(false);
  const [posters, setPosters] = useState<Poster[]>([]);
  const [index, setIndex] = useState(0);
  const [now, setNow] = useState(() => new Date());
  // Set when the idle watch starts, not during render.
  const lastInput = useRef(0);
  const activeRef = useRef(false);
  // What Enter or a click would open: read by the input listener, which is
  // installed once and would otherwise see the first poster forever.
  const currentRef = useRef<Poster | null>(null);
  // Whether this showing locked the app as it started, so waking it locks.
  const lockingRef = useRef(false);
  const disguisedRef = useRef(disguised);
  useEffect(() => {
    activeRef.current = active;
    disguisedRef.current = disguised;
  }, [active, disguised]);
  useEffect(() => {
    currentRef.current = posters.length > 0 ? posters[index % posters.length] : null;
  }, [posters, index]);

  // Idle watch: any input resets the clock, and while showing, dismisses it.
  useEffect(() => {
    if (!screensaver) return;
    lastInput.current = Date.now();
    const begin = () => {
      startedAt.current = Date.now();
      lockingRef.current = readAutoLockPrefs().lockOnScreensaver;
      if (lockingRef.current) announceScreensaverLocking();
      setActive(true);
    };
    const onInput = (event: Event) => {
      lastInput.current = Date.now();
      if (!activeRef.current || Date.now() - startedAt.current <= GRACE_MS) return;
      // Don't let the wake-up key or click reach the page underneath.
      if (event.type === "keydown" || event.type === "pointerdown") {
        event.preventDefault();
        event.stopPropagation();
      }
      const opens =
        !disguisedRef.current &&
        (event.type === "pointerdown" || (event.type === "keydown" && (event as KeyboardEvent).key === "Enter"));
      const poster = currentRef.current;
      setActive(false);
      if (opens && poster) {
        void navigate({ to: "/watch/$itemId", params: { itemId: String(poster.id) }, search: {} });
      }
      // After the navigation, so unlocking lands on the video just chosen.
      if (lockingRef.current) requestLockNow();
      lockingRef.current = false;
    };
    const events = ["pointermove", "pointerdown", "keydown", "wheel", "touchstart"] as const;
    for (const type of events) window.addEventListener(type, onInput, { capture: true, passive: type !== "keydown" && type !== "pointerdown" });
    window.addEventListener(SCREENSAVER_START_EVENT, begin);
    const timer = setInterval(() => {
      if (activeRef.current || document.hidden) return;
      if (Date.now() - lastInput.current < idleMs) return;
      if (somethingPlaying()) {
        lastInput.current = Date.now();
        return;
      }
      begin();
    }, 5000);
    return () => {
      for (const type of events) window.removeEventListener(type, onInput, { capture: true });
      window.removeEventListener(SCREENSAVER_START_EVENT, begin);
      clearInterval(timer);
    };
  }, [screensaver, idleMs, navigate]);

  // A fresh random set each time it starts. None under a disguise.
  useEffect(() => {
    if (!active || disguised) return;
    let cancelled = false;
    void fetch(`/api/media-items?sort=random${SOURCE_FILTERS[screensaverSource]}`)
      .then((res) => (res.ok ? res.json() : { items: [] }))
      .then((body: { items: (Poster & { itemType?: string })[] }) => {
        if (cancelled) return;
        setPosters(body.items.filter((item) => item.itemType === undefined || item.itemType === "video"));
        setIndex(0);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [active, disguised, screensaverSource]);

  useEffect(() => {
    if (!active) return;
    const slide = setInterval(() => setIndex((i) => i + 1), slideMs);
    const clock = setInterval(() => setNow(new Date()), 15_000);
    return () => {
      clearInterval(slide);
      clearInterval(clock);
    };
  }, [active, slideMs]);

  if (!screensaver || !active) return null;

  const time = now.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  const date = now.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });

  if (disguised) {
    return (
      <div
        className="fixed inset-0 z-[200] grid cursor-none place-items-center bg-black text-white"
        aria-label="Screensaver — move the mouse or press any key"
        role="presentation"
      >
        <div className="text-center">
          <p className="text-7xl font-light tabular-nums tracking-tight">{time}</p>
          <p className="mt-2 text-sm text-white/60">{date}</p>
        </div>
      </div>
    );
  }

  // The current poster and the one fading out behind it.
  const shown = posters.length > 0 ? [index - 1, index].filter((i) => i >= 0) : [];
  const current = posters.length > 0 ? posters[index % posters.length] : null;
  const credit = current
    ? [current.performers.map((p) => p.name).join(", "), current.studio].filter(Boolean).join(" · ")
    : "";
  return (
    <div
      className="fixed inset-0 z-[200] cursor-none overflow-hidden bg-black"
      aria-label="Screensaver — move the mouse or press any key"
      role="presentation"
    >
      {shown.map((i) => {
        const poster = posters[i % posters.length];
        // Alternating drift directions, so consecutive posters don't all
        // slide the same way.
        const dx = i % 2 === 0 ? "-3%" : "3%";
        const dy = i % 3 === 0 ? "-2%" : "2%";
        return (
          <img
            key={i}
            src={thumbnailUrl(poster, backdropSize())}
            alt=""
            className="absolute inset-0 h-full w-full object-cover"
            style={
              motion === "full"
                ? ({
                    animation: `${i === index ? "screensaver-in 1.6s ease-out forwards, " : ""}screensaver-drift ${slideMs + 2000}ms linear forwards`,
                    "--dx": dx,
                    "--dy": dy,
                  } as React.CSSProperties)
                : i === index
                  ? { animation: "screensaver-in 1.6s ease-out forwards" }
                  : undefined
            }
          />
        );
      })}
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-black/20" />
      {posters.length === 0 && (
        <p className="absolute inset-0 grid place-items-center text-sm text-white/50">
          Nothing to stare at for this choice.
        </p>
      )}
      {screensaverClock && (
        <div className="pointer-events-none absolute bottom-8 left-8 text-white">
          <p className="text-6xl font-light tabular-nums tracking-tight drop-shadow">{time}</p>
          <p className="mt-1 text-sm text-white/70">{date}</p>
        </div>
      )}
      <div className="pointer-events-none absolute bottom-8 right-8 max-w-md text-right text-white">
        {current && (
          // Keyed by slide, so it fades in with its poster.
          <div key={index} style={{ animation: "screensaver-in 1.6s ease-out forwards" }}>
            <p className="sensitive line-clamp-2 text-lg font-semibold drop-shadow">{current.title}</p>
            {credit && <p className="sensitive mt-0.5 truncate text-sm text-white/70">{credit}</p>}
          </div>
        )}
        <p className="mt-2 text-xs text-white/40">
          {current ? "Enter to watch · any key to return" : "Move the mouse or press any key"}
        </p>
      </div>
    </div>
  );
}
