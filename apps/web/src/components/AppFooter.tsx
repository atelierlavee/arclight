// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useState } from "react";
import { Clapperboard, Film, LayoutGrid, HardDrive, Moon, Sun, Sunrise, Sunset, type LucideIcon } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { fetchItem } from "@/lib/mediaItemApi";
import { qk } from "@/lib/queryKeys";
import { formatBytes, useLibraryStats } from "@/lib/statsApi";

export function AppFooter({
  nowPlayingId,
  onOpenNowPlaying,
  onOpenLauncher,
  launcherOpen,
}: {
  /** The mini player's video, or null when nothing is playing in it. */
  nowPlayingId: number | null;
  onOpenNowPlaying: () => void;
  /** Opens the launcher: every page, action and setting behind one search. */
  onOpenLauncher: () => void;
  launcherOpen: boolean;
}) {
  // The player already loaded this, so it comes from cache.
  const { data: nowPlaying } = useQuery({
    queryKey: qk.mediaItem.detail(nowPlayingId ?? 0),
    queryFn: () => fetchItem(nowPlayingId!),
    enabled: nowPlayingId !== null,
  });
  // Shares one cache entry with the sidebar, notification centre and settings
  // panel, so this is served from cache rather than a second request.
  const { data: stats } = useLibraryStats();

  // Built as a list rather than written out with separators between them.
  // Interleaved "·" spans wrap like any other word, so on a narrow screen one
  // would land at the end of a line with nothing after it — the footer read
  // as though it had been cut off. Spacing does the separating instead.
  const figures = stats
    ? [
        { key: "videos", text: `${stats.videos} videos`, icon: Film },
        stats.totalBytes > 0
          ? { key: "size", text: formatBytes(stats.totalBytes), icon: HardDrive }
          : null,
      ].filter((f): f is { key: string; text: string; icon: LucideIcon } => f !== null)
    : [];

  return (
    <footer className="border-t border-foreground/5 bg-background/75 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] text-xs text-muted-foreground backdrop-blur-md md:px-6">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <button
            type="button"
            onClick={onOpenLauncher}
            aria-label="Jump anywhere"
            aria-expanded={launcherOpen}
            title="Jump anywhere (Ctrl/⌘ + J)"
            // The one control in the footer: a quiet filled circle, enough
            // to read as a button beside the plain text without shouting.
            className="-my-2 flex size-9 items-center justify-center rounded-full bg-foreground/[0.07] text-foreground/90 transition-colors hover:bg-foreground/15 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary"
          >
            <LayoutGrid className="size-[18px]" />
          </button>
          <span className="flex items-center gap-2 font-medium text-foreground/80">
            <Clapperboard className="size-3.5" />
            Arc Light
          </span>
          {/* Two shortcuts have no button anywhere — this is how you'd find
              out they exist at all. Padded out to a usable tap target, and
              pulled back in by the same amount so the row keeps its height. */}
          <Link
            to="/guide"
            className="-my-1.5 py-1.5 transition-colors hover:text-foreground"
          >
            Guide
          </Link>
          <Link
            to="/help"
            className="-my-1.5 py-1.5 transition-colors hover:text-foreground"
          >
            Shortcuts
          </Link>
          <a
            href="/api/docs"
            target="_blank"
            rel="noreferrer"
            className="-my-1.5 py-1.5 transition-colors hover:text-foreground"
          >
            API docs
          </a>
        </div>

        {nowPlayingId !== null && nowPlaying && (
          <button
            type="button"
            onClick={onOpenNowPlaying}
            title="Open on its watch page"
            className="group -my-1.5 flex min-w-0 max-w-full items-center gap-2 py-1.5 text-left transition-colors hover:text-foreground md:max-w-md"
          >
            <span aria-hidden className="relative flex size-2 shrink-0">
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-primary opacity-60 motion-reduce:hidden" />
              <span className="relative inline-flex size-2 rounded-full bg-primary" />
            </span>
            <span className="shrink-0 uppercase tracking-[0.18em] text-[10px] text-primary">Now playing</span>
            <span className="sensitive truncate text-foreground/80 group-hover:text-foreground">
              {nowPlaying.title}
            </span>
          </button>
        )}

        {/* Lives here rather than in the sidebar so collapsing the rail never
            hides it. Hidden on phones: pinned, the counts would wrap to a second and
            third line and take a permanent bite out of a small screen. */}
        <div className="hidden flex-wrap items-center gap-x-3 gap-y-1 md:flex">
          {figures.map((figure) => (
            <span key={figure.key} className="flex items-center gap-1.5 text-foreground/80">
              <figure.icon className="size-3.5 text-muted-foreground" />
              {figure.text}
            </span>
          ))}
          <FooterClock />
        </div>
      </div>
    </footer>
  );
}

/**
 * The time of day, in the browser's own 12- or 24-hour style. Ticks on the
 * minute boundary rather than every 60s from mount, so it never sits a
 * minute behind the system clock.
 */
function FooterClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      const next = new Date();
      timer = setTimeout(() => {
        setNow(new Date());
        schedule();
      }, 60_000 - (next.getSeconds() * 1000 + next.getMilliseconds()) + 50);
    };
    schedule();
    return () => clearTimeout(timer);
  }, []);

  // The icon follows the day: sunrise 5–8, sun until 17, sunset until 20,
  // moon through the night.
  const hour = now.getHours();
  const TimeOfDay = hour >= 5 && hour < 8 ? Sunrise : hour < 17 && hour >= 8 ? Sun : hour >= 17 && hour < 20 ? Sunset : Moon;

  return (
    <time dateTime={now.toISOString()} className="flex items-center gap-1.5 tabular-nums text-foreground/80">
      <TimeOfDay className="size-3.5 text-muted-foreground" />
      {now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
    </time>
  );
}
