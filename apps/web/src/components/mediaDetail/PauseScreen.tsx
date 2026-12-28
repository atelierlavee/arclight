// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import type { Performer } from "@/lib/mediaItemApi";
import { cn, formatDuration } from "@/lib/utils";

/** "24 min left", rounded up so the last seconds still read as a minute; null without a duration. */
export function minutesLeftLabel(durationSeconds: number | null, currentTime: number): string | null {
  if (durationSeconds === null || !(durationSeconds > 0)) return null;
  const left = Math.max(0, durationSeconds - currentTime);
  const minutes = Math.ceil(left / 60);
  return minutes <= 1 ? "1 min left" : `${minutes} min left`;
}

/** A release date as "12 Mar 2024", read as the calendar day it names wherever you are. */
function releaseDay(date: string | null): string | null {
  if (!date) return null;
  const parsed = new Date(`${date.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

/**
 * The pause screen (docs/pause-screen-plan.md): after a few seconds paused,
 * the frame dims from the left and says what you're watching and how much
 * is left. It takes no clicks, so a click still lands on the video beneath
 * and plays it.
 */
export function PauseScreen({
  visible,
  title,
  studio,
  releaseDate,
  durationSeconds,
  performers,
  description,
  currentTime,
  chapter,
}: {
  visible: boolean;
  title: string;
  studio: string | null;
  releaseDate: string | null;
  durationSeconds: number | null;
  performers: Performer[];
  description: string | null;
  currentTime: number;
  /** The chapter playing at the pause, if the video has any. */
  chapter: string | null;
}) {
  const facts = [studio, releaseDay(releaseDate), formatDuration(durationSeconds)].filter(Boolean);
  const left = minutesLeftLabel(durationSeconds, currentTime);
  return (
    <div
      aria-hidden={!visible}
      data-testid="pause-screen"
      className={cn(
        "pointer-events-none absolute inset-0 z-10 flex items-center bg-gradient-to-r from-black/85 via-black/55 to-black/10 text-white transition-opacity",
        // A slow dim on the way in; gone at once on the way out, so pressing
        // play never shows the details fading over the moving picture.
        visible ? "opacity-100 duration-700" : "opacity-0 duration-0",
      )}
    >
      <div className="max-w-[min(36rem,70%)] space-y-3 px-6 md:px-12 [:fullscreen_&]:px-20">
        <p className="text-xs font-medium uppercase tracking-[0.2em] text-white/60">You're watching</p>
        <h2 className="line-clamp-2 text-2xl font-bold leading-tight tracking-tight md:text-4xl">{title}</h2>
        {(facts.length > 0 || left) && (
          <p className="text-sm text-white/75">
            {facts.join(" · ")}
            {left && (
              <>
                {facts.length > 0 && <span className="px-2 text-white/40">|</span>}
                <span className="font-medium text-white">{left}</span>
              </>
            )}
          </p>
        )}
        {performers.length > 0 && (
          <p className="text-sm text-white/85">{performers.map((p) => p.name).join(", ")}</p>
        )}
        {chapter && <p className="text-sm text-white/70">Now: {chapter}</p>}
        {/* Left out on a phone, where the frame is too small for a paragraph. */}
        {description && (
          <div className="hidden sm:block">
            <p className="line-clamp-3 text-sm leading-relaxed text-white/70 md:line-clamp-4">{description}</p>
          </div>
        )}
      </div>
    </div>
  );
}
