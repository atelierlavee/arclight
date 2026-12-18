// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useState } from "react";
import { useRouterState } from "@tanstack/react-router";
import { AppShell } from "@/components/AppShell";
import { YouTabs } from "@/components/YouTabs";
import { openDetails } from "@/lib/appEvents";
import { isProgress, useProgress } from "@/lib/progressApi";
import { cn } from "@/lib/utils";
import { Scene } from "./stats/Scenes";
import { History } from "./sins/History";
import { Goals, Opening, Seasons } from "./sins/Season";

/**
 * Sins, told in chapters: who you are (rank and the season's track), what's
 * left to do (this week's quests, this season's trials), your viewing as a
 * story ending in trophies, and the seasons behind you.
 *
 * Quests are this week's goals, trials this season's, trophies for good —
 * each kind of goal once, so one video doesn't set off all of them.
 */
export function SinsPage() {
  return (
    // No shell title: the rank is the title.
    <AppShell actions={<YouTabs />}>
      <SinsView />
    </AppShell>
  );
}

const CHAPTERS = [
  { id: "rank", label: "You" },
  { id: "quests", label: "To do" },
  { id: "story", label: "Your story" },
  { id: "trophies", label: "Trophies" },
  { id: "seasons", label: "Seasons" },
] as const;

function SinsView() {
  const { data, isLoading, isError } = useProgress();
  const progress = isProgress(data) ? data : null;

  // A toast's "View" lands here with #quests or #trophies; those chapters
  // only exist once their data has, so the browser's own jump would miss.
  const hash = useRouterState({ select: (state) => state.location.hash });
  useEffect(() => {
    if (hash && hash !== "trophies" && progress)
      document.getElementById(hash)?.scrollIntoView({ behavior: "smooth" });
  }, [hash, progress]);

  return (
    <div className="relative pb-16">
      {/* The room's light: a low pink glow up top, violet further down. */}
      <div aria-hidden className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute -left-1/4 -top-1/3 h-[80vh] w-[80vw] rounded-full bg-[#ff2d95]/[0.07] blur-[120px]" />
        <div className="absolute -bottom-1/3 -right-1/4 h-[70vh] w-[70vw] rounded-full bg-[#b026ff]/[0.07] blur-[120px]" />
      </div>

      {isLoading ? (
        <Scene>
          <div role="status" aria-label="Loading your sins" className="h-64 animate-pulse rounded-xl bg-muted/40" />
        </Scene>
      ) : isError ? (
        <Scene full={false}>
          <p role="alert" className="text-destructive">
            Couldn't load your sins. Try again in a moment.
          </p>
        </Scene>
      ) : progress ? (
        <>
          <ChapterRail />
          <Opening progress={progress} />
          <Goals progress={progress} onOpenItem={(id) => openDetails(id)} />
          <History />
          <Seasons progress={progress} />
        </>
      ) : (
        // A decoy session: nothing here, as if nobody had ever played.
        <Scene full={false}>
          <p className="py-24 text-center text-muted-foreground">Nothing here yet.</p>
        </Scene>
      )}
    </div>
  );
}

/**
 * The chapters down the right edge on a wide screen: a dot each, the one
 * you're in lit and named, a click away from any other.
 */
function ChapterRail() {
  const [current, setCurrent] = useState<string>(CHAPTERS[0].id);
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    // A chapter is "current" once it crosses the middle of the window.
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) if (entry.isIntersecting) setCurrent(entry.target.id);
      },
      { rootMargin: "-45% 0px -50% 0px" },
    );
    // Chapters arrive as their data does; look again shortly after.
    const watch = () => {
      for (const chapter of CHAPTERS) {
        const node = document.getElementById(chapter.id);
        if (node) observer.observe(node);
      }
    };
    watch();
    const later = window.setTimeout(watch, 1500);
    return () => {
      window.clearTimeout(later);
      observer.disconnect();
    };
  }, []);

  return (
    <nav aria-label="Chapters" className="fixed right-6 top-1/2 z-20 hidden -translate-y-1/2 xl:block">
      <ol className="flex flex-col items-end gap-4">
        {CHAPTERS.map((chapter) => {
          const lit = chapter.id === current;
          return (
            <li key={chapter.id}>
              <button
                type="button"
                onClick={() => document.getElementById(chapter.id)?.scrollIntoView({ behavior: "smooth" })}
                aria-current={lit ? "true" : undefined}
                className="group flex items-center gap-3"
              >
                <span
                  className={cn(
                    "text-[11px] font-semibold uppercase tracking-[0.25em] transition-opacity",
                    lit ? "opacity-100" : "opacity-0 group-hover:opacity-70",
                  )}
                >
                  {chapter.label}
                </span>
                <span
                  className={cn(
                    "block rounded-full transition-all",
                    lit
                      ? "h-6 w-1 bg-gradient-to-b from-[#ff2d95] to-[#b026ff]"
                      : "h-2 w-1 bg-foreground/25 group-hover:bg-foreground/60",
                  )}
                />
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
