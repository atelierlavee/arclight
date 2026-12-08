// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useState } from "react";
import { circleStyle, performerPortraitUrl, type PerformerSummary } from "@/lib/performerApi";
import { cn } from "@/lib/utils";

/**
 * How big a name runs in the credits, by where their video count ranks: the
 * busiest tenth headline, the next quarter are featured, and so on down.
 */
function creditTiers(performers: PerformerSummary[]): Map<number, 0 | 1 | 2 | 3> {
  const ranked = [...performers].sort((a, b) => b.videoCount - a.videoCount);
  const tiers = new Map<number, 0 | 1 | 2 | 3>();
  ranked.forEach((performer, index) => {
    const share = (index + 1) / ranked.length;
    tiers.set(performer.id, share <= 0.1 ? 0 : share <= 0.35 ? 1 : share <= 0.7 ? 2 : 3);
  });
  return tiers;
}

const TIER_CLASS = [
  "text-4xl font-black uppercase tracking-tight md:text-6xl",
  "text-3xl font-bold tracking-tight md:text-4xl",
  "text-2xl font-semibold tracking-tight md:text-3xl",
  "text-lg font-medium md:text-xl",
] as const;

/**
 * Performers as an end-credits roll: names centred and flowing, each sized
 * by how much of the library they're in, in the order given. The performers
 * page's list view, and the cast on Home.
 *
 * Hovering one lights it and dims the rest, and their photo opens out beside
 * the name — the picture comes to the name rather than sitting in a frame
 * at the side of the page.
 */
export function PerformerCredits({
  performers,
  onOpen,
}: {
  performers: PerformerSummary[];
  onOpen: (performer: PerformerSummary) => void;
}) {
  const [hoveredId, setHoveredId] = useState<number | null>(null);
  const tiers = creditTiers(performers);
  return (
    <ul
      className="mx-auto flex max-w-6xl flex-wrap items-baseline justify-center gap-x-7 gap-y-3 py-6 text-center md:gap-x-10 md:gap-y-4 md:py-10"
      onMouseLeave={() => setHoveredId(null)}
    >
      {performers.map((performer) => {
        const tier = tiers.get(performer.id) ?? 3;
        const lit = hoveredId === performer.id;
        const dimmed = hoveredId !== null && !lit;
        const portrait = performerPortraitUrl(performer);
        return (
          <li key={performer.id}>
            <button
              type="button"
              onClick={() => onOpen(performer)}
              onMouseEnter={() => setHoveredId(performer.id)}
              onFocus={() => setHoveredId(performer.id)}
              onBlur={() => setHoveredId(null)}
              className={cn(
                "group inline-flex items-baseline transition-[color,opacity] duration-300 focus-visible:outline-none",
                TIER_CLASS[tier],
                lit
                  ? "text-foreground"
                  : dimmed
                    ? "text-foreground/15"
                    : performer.isFollowed
                      ? "text-primary/85"
                      : tier === 0
                        ? "text-foreground/90"
                        : "text-foreground/60",
              )}
            >
              {/* The photo opens out in front of the name, at the name's own size. */}
              {portrait && (
                <span
                  aria-hidden
                  className={cn(
                    "inline-block size-[0.95em] shrink-0 self-center overflow-hidden rounded-full transition-[width,margin,opacity] duration-300 ease-out",
                    lit ? "mr-[0.3em] w-[0.95em] opacity-100" : "mr-0 w-0 opacity-0",
                  )}
                >
                  {lit && (
                    <img src={portrait} alt="" style={circleStyle(performer)} className="size-full object-cover" />
                  )}
                </span>
              )}
              <span className="sensitive">{performer.name}</span>
              <sup
                className={cn(
                  "ml-1 font-mono text-[10px] font-normal tracking-normal tabular-nums transition-colors md:text-xs",
                  lit ? "text-primary" : "text-muted-foreground/70",
                )}
              >
                {performer.videoCount}
              </sup>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
