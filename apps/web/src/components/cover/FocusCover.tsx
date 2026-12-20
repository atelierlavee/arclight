// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useCallback, useEffect, useRef, useState } from "react";
import { Pause, Play, RotateCcw, SkipForward } from "lucide-react";
import "@fontsource-variable/manrope";
import { cn } from "@/lib/utils";

/**
 * The disguise's working app: a focus timer. Focus for 25 minutes, a short
 * break, and a long one after every fourth session, the way such timers go.
 * Real in every part (it counts, chimes, keeps today's tally), so whoever
 * looks at it finds an ordinary productivity app and nothing to wonder at.
 *
 * Kept in this browser only. It stores nothing about the library, and a
 * timer's tally belonging to one device is what you'd expect of one.
 */

type Mode = "focus" | "short" | "long";

/**
 * Each mode's two colours, on a dark page: a glow behind the time, the
 * progress line running from one to the other, the active tab, the play
 * button. Warm for focus, cool for rest.
 */
const MODES: Record<Mode, { label: string; tagline: string; minutes: number; from: string; to: string }> = {
  focus: { label: "Focus", tagline: "One thing at a time. Make it count.", minutes: 25, from: "#ff6a55", to: "#ffb347" },
  short: { label: "Break", tagline: "Stand up, stretch, look away from the screen.", minutes: 5, from: "#34d399", to: "#22d3ee" },
  long: { label: "Long break", tagline: "Step away for real. You’ve earned it.", minutes: 15, from: "#818cf8", to: "#c084fc" },
};

/** A long break after this many focus sessions. */
const LONG_EVERY = 4;
const STORAGE_KEY = "focus-timer";

type Saved = { day: string; done: number; minutes: number; task: string };

const today = () => new Date().toISOString().slice(0, 10);

function load(): Saved {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as Partial<Saved> | null;
    const task = typeof saved?.task === "string" ? saved.task : "";
    // A new day starts the tally again, as it would in any timer.
    if (!saved || saved.day !== today()) return { day: today(), done: 0, minutes: 0, task };
    return {
      day: saved.day,
      done: Number.isFinite(saved.done) ? Number(saved.done) : 0,
      minutes: Number.isFinite(saved.minutes) ? Number(saved.minutes) : 0,
      task,
    };
  } catch {
    return { day: today(), done: 0, minutes: 0, task: "" };
  }
}

function store(saved: Saved): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
  } catch {
    // Without storage the timer still runs; the tally just isn't kept.
  }
}

/** "24:05" */
const clock = (ms: number) => {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
};

/** A soft two-note chime when a session ends. Silent where audio isn't allowed. */
function chime(): void {
  try {
    const Context = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Context) return;
    const ctx = new Context();
    [660, 880].forEach((frequency, index) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const start = ctx.currentTime + index * 0.25;
      osc.frequency.value = frequency;
      osc.type = "sine";
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.2, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.6);
      osc.connect(gain).connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.65);
    });
    setTimeout(() => void ctx.close(), 1500);
  } catch {
    // No sound, no matter.
  }
}

/** Two taps on the clock this close together are a double-tap. */
const DOUBLE_TAP_MS = 350;

export function FocusCover({ onDoubleTapClock }: { onDoubleTapClock?: () => void } = {}) {
  const lastTap = useRef(0);
  const tapClock = () => {
    if (!onDoubleTapClock) return;
    const now = Date.now();
    if (now - lastTap.current <= DOUBLE_TAP_MS) {
      lastTap.current = 0;
      onDoubleTapClock();
    } else {
      lastTap.current = now;
    }
  };
  const [saved, setSaved] = useState<Saved>(load);
  const [mode, setMode] = useState<Mode>("focus");
  // Counted from an end time rather than by ticks, so a tab in the
  // background (where timers are slowed) still finishes on the minute.
  const [endsAt, setEndsAt] = useState<number | null>(null);
  const [remaining, setRemaining] = useState(MODES.focus.minutes * 60_000);
  const [now, setNow] = useState(Date.now());
  const running = endsAt !== null;
  const length = MODES[mode].minutes * 60_000;
  const left = running ? Math.max(0, endsAt - now) : remaining;

  const update = useCallback((patch: Partial<Saved>) => {
    setSaved((current) => {
      const next = { ...current, ...patch };
      store(next);
      return next;
    });
  }, []);

  const switchTo = useCallback((next: Mode) => {
    setMode(next);
    setEndsAt(null);
    setRemaining(MODES[next].minutes * 60_000);
  }, []);

  const start = () => setEndsAt(Date.now() + left);
  const pause = () => {
    setRemaining(left);
    setEndsAt(null);
  };
  const reset = () => {
    setEndsAt(null);
    setRemaining(length);
  };

  // What follows a session: a break after focus (a long one every fourth),
  // focus after a break.
  const finished = useRef(false);
  const complete = useCallback(
    (counted: boolean) => {
      if (mode === "focus") {
        const done = counted ? saved.done + 1 : saved.done;
        if (counted) update({ done, minutes: saved.minutes + MODES.focus.minutes, day: today() });
        switchTo(done > 0 && done % LONG_EVERY === 0 ? "long" : "short");
      } else {
        switchTo("focus");
      }
    },
    [mode, saved.done, saved.minutes, switchTo, update],
  );

  useEffect(() => {
    if (!running) return;
    finished.current = false;
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [running]);

  useEffect(() => {
    if (running && left === 0 && !finished.current) {
      finished.current = true;
      chime();
      complete(true);
    }
  }, [running, left, complete]);

  // Space starts and pauses, as in most timers, unless you're typing.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.code !== "Space" || event.target instanceof HTMLInputElement) return;
      event.preventDefault();
      if (running) pause();
      else start();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const progress = Math.min(1, Math.max(0, 1 - left / length));
  const look = MODES[mode];
  const gradient = `linear-gradient(90deg, ${look.from}, ${look.to})`;
  // Where this session sits in the cycle of four before a long break.
  const inCycle = saved.done % LONG_EVERY;
  const hours = Math.floor(saved.minutes / 60);

  return (
    <div
      className="relative flex min-h-dvh flex-1 flex-col items-center overflow-hidden bg-[#0b0b0c] px-6 pb-10 pt-24 text-zinc-100"
      style={{ fontFamily: '"Manrope Variable", system-ui, sans-serif' }}
    >
      {/* A soft glow of the mode's colour behind the time, brighter while it runs. */}
      <div
        aria-hidden
        className="pointer-events-none absolute left-1/2 top-[44%] size-[90vmin] -translate-x-1/2 -translate-y-1/2 rounded-full transition-all duration-1000"
        style={{
          background: `radial-gradient(closest-side, ${look.from}2e, ${look.to}12 50%, transparent 100%)`,
          opacity: running ? 1 : 0.55,
        }}
      />

      <div role="tablist" aria-label="Timer" className="relative flex items-center gap-1 rounded-full bg-white/[0.04] p-1 text-sm ring-1 ring-white/[0.06]">
        {(Object.keys(MODES) as Mode[]).map((key) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={mode === key}
            onClick={() => switchTo(key)}
            className={cn(
              "rounded-full px-4 py-1.5 font-medium transition-colors",
              mode === key ? "text-zinc-950" : "text-zinc-500 hover:text-zinc-300",
            )}
            style={mode === key ? { background: `linear-gradient(135deg, ${MODES[key].from}, ${MODES[key].to})` } : undefined}
          >
            {MODES[key].label}
          </button>
        ))}
      </div>

      <div className="relative flex w-full flex-1 flex-col items-center justify-center">
        <p
          className="bg-clip-text text-xs font-semibold uppercase tracking-[0.35em] text-transparent"
          style={{ backgroundImage: gradient }}
        >
          {running ? (mode === "focus" ? "Stay with it" : "Take a breather") : left < length ? "Paused" : look.label}
        </p>
        <span
          role="timer"
          aria-live="off"
          onPointerUp={tapClock}
          className="mt-4 touch-manipulation select-none text-[7rem] font-extralight leading-none tracking-[-0.05em] tabular-nums sm:text-[12rem]"
        >
          {clock(left)}
        </span>
        <p className="mt-5 text-center text-base text-zinc-400 sm:text-lg">
          {look.tagline}
        </p>

        <div className="mt-10 h-[3px] w-full max-w-sm overflow-hidden rounded-full bg-white/[0.06]">
          <div
            className="h-full rounded-full transition-[width] duration-300"
            style={{ width: `${progress * 100}%`, backgroundImage: gradient }}
          />
        </div>

        <div className="mt-12 flex items-center gap-10">
          <button
            type="button"
            onClick={reset}
            aria-label="Reset"
            className="text-zinc-500 transition-colors hover:text-zinc-100"
          >
            <RotateCcw className="size-5" strokeWidth={1.75} />
          </button>
          <button
            type="button"
            onClick={running ? pause : start}
            aria-label={running ? "Pause" : left < length ? "Resume" : "Start"}
            className="flex size-16 items-center justify-center rounded-full text-zinc-950 shadow-lg transition-transform hover:scale-105 active:scale-95"
            style={{ backgroundImage: `linear-gradient(135deg, ${look.from}, ${look.to})`, boxShadow: `0 10px 40px -10px ${look.from}99` }}
          >
            {running ? <Pause className="size-6 fill-current" /> : <Play className="ml-0.5 size-6 fill-current" />}
          </button>
          <button
            type="button"
            onClick={() => complete(false)}
            aria-label="Skip to next"
            className="text-zinc-500 transition-colors hover:text-zinc-100"
          >
            <SkipForward className="size-5" strokeWidth={1.75} />
          </button>
        </div>

        <input
          value={saved.task}
          onChange={(event) => update({ task: event.target.value.slice(0, 120) })}
          placeholder="What are you working on?"
          aria-label="What are you working on?"
          className="mt-16 w-full max-w-md bg-transparent text-center text-lg font-medium text-zinc-100 outline-none placeholder:font-normal placeholder:text-zinc-600"
          style={{ caretColor: look.from }}
        />
      </div>

      <footer className="relative flex items-center gap-4 text-xs text-zinc-500">
        <div className="flex items-center gap-1.5" aria-label={`${inCycle} of ${LONG_EVERY} sessions before a long break`}>
          {Array.from({ length: LONG_EVERY }, (_, index) => (
            <span
              key={index}
              aria-hidden
              className="size-1.5 rounded-full"
              style={{ background: index < inCycle ? MODES.focus.from : "rgb(255 255 255 / 0.1)" }}
            />
          ))}
        </div>
        <span className="tabular-nums">
          {saved.done} {saved.done === 1 ? "session" : "sessions"} · {hours > 0 && `${hours}h `}
          {saved.minutes % 60}m today
        </span>
      </footer>
    </div>
  );
}
