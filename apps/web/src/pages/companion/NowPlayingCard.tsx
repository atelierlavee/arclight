// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { Flame, Pause, Play, RotateCcw, RotateCw, SkipForward, Volume2, VolumeX } from "lucide-react";
import type { NowPlaying } from "@/lib/desktopBridge";
import { thumbnailUrl } from "@/lib/mediaItemApi";
import { cn } from "@/lib/utils";
import { ROW, clock, send, showMain } from "./shared";

/**
 * What's playing in the main window, driven from here: play and pause, ten
 * seconds back and on, a fire mark, the next in the queue, and volume. The
 * window stays where it is; the title brings it forward.
 */
export function NowPlayingCard({ playing }: { playing: NowPlaying }) {
  const share = playing.duration > 0 ? Math.min(100, (playing.position / playing.duration) * 100) : 0;
  const button = (label: string, icon: React.ReactNode, run: () => void, options: { big?: boolean; disabled?: boolean } = {}) => (
    <button
      {...ROW}
      type="button"
      aria-label={label}
      title={label}
      disabled={options.disabled}
      onClick={run}
      className={cn(
        "flex items-center justify-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/40 disabled:opacity-30",
        options.big
          ? "size-10 bg-foreground text-background hover:opacity-90"
          : "size-8 text-muted-foreground hover:bg-foreground/10 hover:text-foreground",
      )}
    >
      {icon}
    </button>
  );

  return (
    <section className="border-b border-foreground/10 px-5 pb-4 pt-4">
      <p className="pb-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-[#ff5fae]">
        {playing.paused ? "Paused" : "Now playing"}
      </p>
      <button {...ROW} type="button" onClick={showMain} className="flex w-full items-center gap-3 text-left focus-visible:outline-none">
        <img
          src={thumbnailUrl({ id: playing.id, thumbnailFile: playing.thumbnailFile }, "small")}
          alt=""
          className="aspect-video w-20 shrink-0 rounded-md bg-secondary object-cover"
        />
        <span className="min-w-0 flex-1">
          <span className="sensitive line-clamp-2 text-[13px] font-semibold leading-snug">{playing.title}</span>
          <span className="block pt-0.5 text-[11px] tabular-nums text-muted-foreground">
            {clock(playing.position)}
            {playing.duration > 0 && ` / ${clock(playing.duration)}`}
          </span>
        </span>
      </button>
      <div className="mt-3 h-0.5 overflow-hidden rounded-full bg-foreground/10">
        <div className="h-full bg-gradient-to-r from-[#ff2d95] to-[#b026ff]" style={{ width: `${share}%` }} />
      </div>
      <div className="mt-3 flex items-center justify-between">
        <div className="flex items-center gap-1">
          {button("Back 10 seconds", <RotateCcw className="size-4" />, () => send({ type: "skip-back" }))}
          {button(
            playing.paused ? "Play" : "Pause",
            playing.paused ? <Play className="size-4 translate-x-px" /> : <Pause className="size-4" />,
            () => send({ type: "toggle-play" }),
            { big: true },
          )}
          {button("Forward 10 seconds", <RotateCw className="size-4" />, () => send({ type: "skip-forward" }))}
          {button("Next in queue", <SkipForward className="size-4" />, () => send({ type: "next" }), {
            disabled: !playing.hasNext,
          })}
          {button("Mark it hot", <Flame className="size-4" />, () => send({ type: "fire" }))}
        </div>
        <div className="flex items-center gap-1.5">
          {button(
            playing.muted ? "Unmute" : "Mute",
            playing.muted || playing.volume === 0 ? <VolumeX className="size-4" /> : <Volume2 className="size-4" />,
            () => send({ type: "mute" }),
          )}
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={playing.muted ? 0 : playing.volume}
            onChange={(event) => send({ type: "volume", value: Number(event.target.value) })}
            aria-label="Volume"
            className="h-1 w-16 cursor-pointer accent-[#ff2d95]"
          />
        </div>
      </div>
    </section>
  );
}
