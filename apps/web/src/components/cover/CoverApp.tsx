// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useRef } from "react";
import type { Disguise } from "@/lib/disguise";
import { PANIC_WINDOW_MS, useNeutralTab } from "@/lib/autoLock";
import { FocusCover } from "./FocusCover";

/**
 * What the decoy password (and the panic key) opens: a small, real, working
 * focus timer, the app the disguise claims to be, and nothing else. It
 * is drawn instead of the library app, so no page of it ever loads and no
 * request about the library is made.
 *
 * Deliberately unlike Arc Light: plain and dark, system font, no accent, no
 * film. What it keeps (today's tally, the task) stays in this browser.
 */
export function CoverApp({
  disguise,
  onExit,
}: {
  disguise: Disguise;
  /**
   * The way out, with nothing on screen to say so: Escape twice (as quickly
   * as the panic key itself takes it), or a double-tap on the timer's clock
   * on a touch screen. After the panic key it brings back the password lock,
   * never the library; for the decoy it signs out to the login screen.
   */
  onExit: () => void;
}) {
  // The tab says the disguise for as long as the cover is up.
  useNeutralTab(true);
  const exit = useRef(onExit);
  useEffect(() => {
    exit.current = onExit;
  });
  useEffect(() => {
    let last = 0;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.repeat) return;
      const now = Date.now();
      if (now - last <= PANIC_WINDOW_MS) {
        last = 0;
        exit.current();
      } else {
        last = now;
      }
    }
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);
  // A dark page, whatever the real app's theme: the cover is its own app.
  useEffect(() => {
    const root = document.documentElement;
    const previous = root.style.colorScheme;
    root.style.colorScheme = "dark";
    return () => {
      root.style.colorScheme = previous;
    };
  }, []);

  return (
    <div className="relative flex min-h-dvh flex-col bg-[#0b0b0c] font-['Manrope_Variable',system-ui,sans-serif] text-zinc-100">
      {/* Floats over the timer, so its colour runs edge to edge. */}
      <header className="absolute inset-x-0 top-0 z-10 flex items-center gap-3 px-6 py-5 sm:px-10">
        <img src={disguise.icon} alt="" draggable={false} className="size-7 select-none" />
        <span className="text-sm font-medium tracking-tight text-zinc-400">{disguise.name}</span>
      </header>
      <main className="flex min-h-dvh flex-1 flex-col">
        <FocusCover onDoubleTapClock={onExit} />
      </main>
    </div>
  );
}
