// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Timer } from "lucide-react";
import { Portal } from "./Portal";
import { Switch } from "./SettingsSection";
import { useAppearance } from "@/lib/appearance";
import { pauseEverything } from "@/lib/autoLock";
import { isProgress, useProgress } from "@/lib/progressApi";
import { qk } from "@/lib/queryKeys";
import {
  addMinutes,
  claimStoppedOnTime,
  endSession,
  EXTRA_MINUTES,
  IDLE_MS,
  isTimeUp,
  leftMs,
  markWarned,
  MINUTE_CHOICES,
  startSession,
  tick,
  useAsks,
  useSession,
  videoPlaying,
  WARN_MS,
  writeAsks,
} from "@/lib/sessionTimer";
import { useToast } from "@/lib/toast";
import { useFocusTrap } from "@/lib/useFocusTrap";
import { cn } from "@/lib/utils";

const NOTE_MS = 8_000;

const minutes = (ms: number) => `${Math.floor(ms / 60_000)} min`;

function clock(ms: number): string {
  const seconds = Math.ceil(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** Keeps the count, asks at the start, warns near the end and says when time is up. Mounted once, in the frame. */
export function SessionTimer() {
  const session = useSession();
  const left = leftMs(session);

  useEffect(() => {
    let lastActivity = Date.now();
    const touch = () => {
      lastActivity = Date.now();
    };
    const beat = () => {
      const now = Date.now();
      tick(now, { watching: videoPlaying(), active: !document.hidden && now - lastActivity < IDLE_MS });
    };
    beat();
    const timer = window.setInterval(beat, 1000);
    const events = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart"] as const;
    for (const name of events) window.addEventListener(name, touch, { passive: true, capture: true });
    return () => {
      window.clearInterval(timer);
      for (const name of events) window.removeEventListener(name, touch, { capture: true });
    };
  }, []);

  const [note, setNote] = useState(false);
  const warn = left !== null && left > 0 && left <= WARN_MS && !session!.warned;
  useEffect(() => {
    if (!warn) return;
    markWarned();
    setNote(true);
  }, [warn]);
  useEffect(() => {
    if (!note) return;
    const timer = window.setTimeout(() => setNote(false), NOTE_MS);
    return () => window.clearTimeout(timer);
  }, [note]);

  if (session?.asking) return <HowLong />;
  if (isTimeUp(session)) return <TimeUp extended={session!.extended} />;
  if (note && left !== null) return <TwoMinutes left={left} />;
  return null;
}

/** Over a fullscreen video too, where the app's own toasts can't be seen. */
function TwoMinutes({ left }: { left: number }) {
  return createPortal(
    <div
      role="status"
      className="animate-fade-in pointer-events-none fixed left-1/2 top-20 z-[80] -translate-x-1/2 rounded-full bg-black/70 px-4 py-2 text-sm font-medium text-white backdrop-blur-sm"
    >
      {left > 60_000 ? "2 minutes left" : "1 minute left"}
    </div>,
    document.fullscreenElement ?? document.body,
  );
}

/** A full-screen question. Keys stay in it, so none of them reach the player underneath. */
function Overlay({ label, onEscape, children }: { label: string; onEscape?: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useFocusTrap(ref);
  const escape = useRef(onEscape);
  useEffect(() => {
    escape.current = onEscape;
  });
  useEffect(() => {
    const overlay = ref.current;
    if (!overlay) return;
    const before = document.activeElement;
    // It's drawn on the page, which a fullscreen video hides.
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    overlay.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      // Tab goes on to the focus trap.
      if (event.key === "Tab") return;
      event.stopPropagation();
      if (event.key === "Escape") escape.current?.();
    };
    overlay.addEventListener("keydown", onKeyDown);
    return () => {
      overlay.removeEventListener("keydown", onKeyDown);
      if (before instanceof HTMLElement) before.focus();
    };
  }, []);
  return (
    <Portal>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        className="animate-fade-in fixed inset-0 z-[150] flex flex-col items-center justify-center gap-8 bg-black/90 px-6 text-center text-white outline-none backdrop-blur-md"
      >
        {children}
      </div>
    </Portal>
  );
}

const titleClass = "text-5xl font-black tracking-tight sm:text-7xl";
const quietClass = "min-h-11 px-4 text-sm text-white/60 transition-colors hover:text-white focus-visible:text-white";

function HowLong() {
  return (
    <Overlay label="How long today?" onEscape={() => startSession(null)}>
      <h2 className={titleClass}>How long today?</h2>
      <div className="flex items-baseline gap-10 sm:gap-16">
        {MINUTE_CHOICES.map((choice) => (
          <button
            key={choice}
            type="button"
            aria-label={`${choice} minutes`}
            onClick={() => startSession(choice)}
            className="group text-white/70 transition-colors hover:text-primary focus-visible:text-primary"
          >
            <span className="block text-6xl font-black tabular-nums tracking-tighter sm:text-8xl">{choice}</span>
            <span className="text-sm">minutes</span>
          </button>
        ))}
      </div>
      <button type="button" onClick={() => startSession(null)} className={quietClass}>
        No limit
      </button>
    </Overlay>
  );
}

function TimeUp({ extended }: { extended: boolean }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { discreet } = useAppearance();
  // Not where there are no ranks to add to.
  const ranked = isProgress(useProgress().data);
  const points = discreet ? "points" : "Sin";

  useEffect(() => {
    if (document.pictureInPictureElement) void document.exitPictureInPicture().catch(() => {});
    pauseEverything();
    // The queue moving on, or a media key: nothing plays until this is answered.
    const onPlay = (event: Event) => {
      if (event.target instanceof HTMLMediaElement) event.target.pause();
    };
    document.addEventListener("play", onPlay, true);
    return () => document.removeEventListener("play", onPlay, true);
  }, []);

  function done() {
    endSession();
    if (extended || !ranked) return;
    void claimStoppedOnTime().then((earned) => {
      if (!earned) return;
      toast({ variant: "achievement", title: `+${earned} ${points}`, description: "You stopped on time." });
      void queryClient.invalidateQueries({ queryKey: qk.progress });
    });
  }

  return (
    <Overlay label="Time's up">
      <h2 className={titleClass}>Time’s up</h2>
      <p className="max-w-md text-base text-white/70">
        {ranked && !extended ? `Stop here and it's worth 50 ${points}, once a day.` : "That's the time you gave yourself."}
      </p>
      <div className="flex flex-col items-center gap-2">
        <button
          type="button"
          onClick={done}
          className="min-h-12 rounded-full bg-white px-8 text-base font-semibold text-black transition-colors hover:bg-white/90"
        >
          I’m done
        </button>
        <button type="button" onClick={() => addMinutes(EXTRA_MINUTES)} className={quietClass}>
          {EXTRA_MINUTES} more minutes
        </button>
      </div>
    </Overlay>
  );
}

/** In the top bar: the time left, and a small panel to set, extend or stop it. */
export function SessionTimerButton() {
  const session = useSession();
  const asks = useAsks();
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  const left = leftMs(session);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const short = left === null ? null : left <= 60_000 ? clock(left) : `${Math.ceil(left / 60_000)}m`;
  const label = left === null ? "Session timer" : `Session timer: ${Math.ceil(left / 60_000)} min left`;
  const customMinutes = Number(custom);
  const start = (value: number) => {
    startSession(value);
    setCustom("");
    setOpen(false);
  };
  const choice = "transition-colors hover:text-primary focus-visible:text-primary";

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={label}
        title={label}
        onClick={() => setOpen((o) => !o)}
        className={cn(
          "flex h-9 min-w-9 items-center justify-center gap-1.5 rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground",
          short && "px-2.5",
          left !== null && left <= WARN_MS && "text-primary",
        )}
      >
        <Timer className="size-[18px]" />
        {short && <span className="text-xs font-medium tabular-nums">{short}</span>}
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="Session timer"
          className="animate-fade-in absolute right-0 top-full z-40 mt-2 w-72 space-y-5 rounded-xl bg-popover/95 p-5 text-sm shadow-2xl ring-1 ring-white/5 backdrop-blur-xl max-md:fixed max-md:inset-x-4 max-md:top-16 max-md:mt-0 max-md:w-auto"
        >
          {left !== null ? (
            <div>
              <p className="text-5xl font-black tabular-nums tracking-tighter">{clock(left)}</p>
              <p className="mt-1 text-muted-foreground">left of {minutes(session!.limitMs!)}</p>
              <div className="mt-3 flex gap-5 font-medium">
                <button type="button" onClick={() => addMinutes(EXTRA_MINUTES)} className={choice}>
                  {EXTRA_MINUTES} more minutes
                </button>
                <button type="button" onClick={endSession} className={cn(choice, "text-muted-foreground")}>
                  Stop timer
                </button>
              </div>
            </div>
          ) : (
            <div>
              <p className="text-muted-foreground">Tell me after</p>
              <div className="mt-1 flex items-baseline gap-6">
                {MINUTE_CHOICES.map((value) => (
                  <button
                    key={value}
                    type="button"
                    aria-label={`${value} minutes`}
                    onClick={() => start(value)}
                    className={cn(choice, "text-4xl font-black tabular-nums tracking-tighter")}
                  >
                    {value}
                  </button>
                ))}
                <span className="text-muted-foreground">min</span>
              </div>
              <form
                className="mt-3 flex items-center gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (customMinutes >= 1) start(customMinutes);
                }}
              >
                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={600}
                  value={custom}
                  onChange={(event) => setCustom(event.target.value)}
                  placeholder="Other"
                  aria-label="Other number of minutes"
                  className="w-20 border-b border-border bg-transparent py-1 outline-none focus:border-primary"
                />
                <button type="submit" disabled={!(customMinutes >= 1)} className={cn(choice, "font-medium disabled:opacity-30")}>
                  Start
                </button>
              </form>
            </div>
          )}
          {session && (
            <p className="text-muted-foreground">
              Today <span className="font-semibold text-foreground">{minutes(session.watchedMs + session.browsedMs)}</span>
              {session.watchedMs >= 60_000 && `, ${minutes(session.watchedMs)} watching`}
            </p>
          )}
          <label htmlFor="session-timer-ask" className="flex items-center justify-between gap-3 text-muted-foreground">
            Ask when I open the app
            <Switch id="session-timer-ask" checked={asks} onChange={writeAsks} />
          </label>
        </div>
      )}
    </div>
  );
}
