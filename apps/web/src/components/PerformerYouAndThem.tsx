// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useQuery } from "@tanstack/react-query";
import { Play, Sparkles } from "lucide-react";
import { fetchCareer } from "@/components/PerformerCareer";
import { fetchBestBits, planBestBits, startBestBits } from "@/lib/bestBits";
import { thumbnailUrl } from "@/lib/mediaItemApi";
import { useQueue } from "@/lib/queue";
import { qk } from "@/lib/queryKeys";

const PLAY_EVENT = "media-server:play-item";

export type PerformerHistory = {
  firstWatchedAt: string | null;
  lastWatchedAt: string | null;
  seconds: number;
  videosWatched: number;
  plays: number;
  mostWatched: { id: number; title: string; thumbnailFile: string | null; seconds: number } | null;
};

async function fetchHistory(id: number): Promise<PerformerHistory> {
  const res = await fetch(`/api/performers/${id}/history`);
  if (!res.ok) throw new Error(`Could not load your history: ${res.status}`);
  return (await res.json()) as PerformerHistory;
}

/** "12h 40m", "35m". */
function formatTotal(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.round((seconds % 3600) / 60);
  return hours > 0 ? `${hours}h ${minutes}m` : `${Math.max(1, minutes)}m`;
}

/** "Mar 2024". */
function formatMonth(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { month: "short", year: "numeric" });
}

/** "Today", "Yesterday", "5 days ago", then the date. */
function formatLast(iso: string): string {
  const then = new Date(iso);
  const today = new Date();
  const days = Math.round(
    (new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime() -
      new Date(then.getFullYear(), then.getMonth(), then.getDate()).getTime()) /
      86_400_000,
  );
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 30) return `${days} days ago`;
  return then.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

/**
 * You and this performer: when you first and last watched them, how long
 * you've spent with them, how many of their videos you've finished, the one
 * you keep going back to, and their best bits to play back to back. Nothing
 * at all until you've watched them.
 */
export function PerformerYouAndThem({
  performerId,
  name,
  onSelect,
}: {
  performerId: number;
  name: string;
  onSelect: (id: number, autoPlay: boolean) => void;
}) {
  const { data: history } = useQuery({
    queryKey: qk.performerHistory.detail(performerId),
    queryFn: () => fetchHistory(performerId),
  });
  const { data: career } = useQuery({
    queryKey: qk.performerCareer.detail(performerId),
    queryFn: () => fetchCareer(performerId),
  });
  const { data: allBits = [] } = useQuery({ queryKey: qk.bestBits, queryFn: fetchBestBits, staleTime: 60_000 });
  const { add, clear } = useQueue();

  const theirs = new Set(career?.items.map((item) => item.id) ?? []);
  const bits = allBits.filter((bit) => theirs.has(bit.itemId));
  const bitVideos = new Map(bits.map((bit) => [bit.itemId, bit]));

  if (!history || !history.firstWatchedAt) return null;

  function playBestBits() {
    const { order, clips } = planBestBits(bits, theirs);
    if (order.length === 0) return;
    clear();
    for (const id of order.slice(1)) {
      const bit = bitVideos.get(id)!;
      add({ id, title: bit.title, thumbnailFile: bit.thumbnailFile, durationSeconds: bit.durationSeconds });
    }
    startBestBits(clips);
    window.dispatchEvent(new CustomEvent(PLAY_EVENT, { detail: order[0] }));
  }

  const figures: [string, string][] = [
    ["First watched", formatMonth(history.firstWatchedAt)],
    ["Last watched", formatLast(history.lastWatchedAt ?? history.firstWatchedAt)],
    ["Time together", formatTotal(history.seconds)],
    [
      history.plays === 1 ? "Time finished" : "Times finished",
      String(history.plays),
    ],
  ];
  const top = history.mostWatched;

  return (
    <section className="mx-auto max-w-5xl space-y-8">
      <div className="space-y-3">
        <h2 className="flex items-center gap-3 text-xs font-semibold uppercase tracking-[0.35em] text-primary">
          <span className="h-px w-8 bg-primary/60" />
          You and <span className="sensitive">{name}</span>
        </h2>
        <p className="text-sm text-muted-foreground">Every night you&rsquo;ve spent together, counted.</p>
      </div>

      <dl className="grid grid-cols-2 gap-x-6 gap-y-6 md:grid-cols-4">
        {figures.map(([label, value]) => (
          <div key={label} className="flex flex-col-reverse gap-1.5 border-l border-foreground/10 pl-4">
            <dt className="text-[11px] font-semibold uppercase tracking-[0.25em] text-muted-foreground">{label}</dt>
            <dd className="text-2xl font-bold tabular-nums tracking-tight md:text-3xl">{value}</dd>
          </div>
        ))}
      </dl>

      {(top || bits.length > 0) && (
        <div className="grid items-center gap-6 md:grid-cols-2">
          {top && (
            <button
              type="button"
              onClick={() => onSelect(top.id, true)}
              className="group flex items-center gap-4 text-left"
            >
              <span className="relative aspect-video w-36 shrink-0 overflow-hidden rounded-lg bg-secondary">
                <img
                  src={thumbnailUrl({ id: top.id, thumbnailFile: top.thumbnailFile })}
                  alt=""
                  loading="lazy"
                  className="sensitive absolute inset-0 size-full object-cover transition duration-500 group-hover:scale-105"
                />
                <span className="absolute inset-0 flex items-center justify-center bg-black/30 opacity-0 transition-opacity group-hover:opacity-100">
                  <Play className="size-6 fill-white text-white" />
                </span>
              </span>
              <span className="min-w-0 space-y-1">
                <span className="block text-[11px] font-semibold uppercase tracking-[0.25em] text-muted-foreground">
                  Most watched
                </span>
                <span className="sensitive line-clamp-2 block font-semibold leading-snug group-hover:text-primary">
                  {top.title}
                </span>
                <span className="block text-xs text-muted-foreground">{formatTotal(top.seconds)} watched</span>
              </span>
            </button>
          )}

          {bits.length > 0 && (
            <button
              type="button"
              onClick={playBestBits}
              className="group flex items-center gap-4 text-left"
            >
              {/* The stills of the videos the clips come from, side by side,
                  with the sparkle over them. */}
              <span className="relative flex aspect-video w-36 shrink-0 overflow-hidden rounded-lg bg-secondary">
                {[...bitVideos.values()].slice(0, 3).map((bit) => (
                  <img
                    key={bit.itemId}
                    src={thumbnailUrl({ id: bit.itemId, thumbnailFile: bit.thumbnailFile }, "small")}
                    alt=""
                    loading="lazy"
                    className="sensitive h-full min-w-0 flex-1 object-cover transition duration-500 group-hover:scale-105"
                  />
                ))}
                <span className="absolute inset-0 flex items-center justify-center bg-black/45 transition-colors group-hover:bg-black/30">
                  <Sparkles className="size-6 text-white drop-shadow-[0_0_12px_var(--color-primary)]" />
                </span>
              </span>
              <span className="min-w-0 space-y-1">
                <span className="block text-[11px] font-semibold uppercase tracking-[0.25em] text-muted-foreground">
                  Best bits
                </span>
                <span className="block font-semibold leading-snug group-hover:text-primary">Play them back to back</span>
                <span className="block text-xs text-muted-foreground">
                  {bits.length} {bits.length === 1 ? "clip" : "clips"} from {bitVideos.size}{" "}
                  {bitVideos.size === 1 ? "video" : "videos"}
                </span>
              </span>
            </button>
          )}
        </div>
      )}
    </section>
  );
}
