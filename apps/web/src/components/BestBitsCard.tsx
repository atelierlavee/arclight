// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useQuery } from "@tanstack/react-query";
import { Play, Sparkles } from "lucide-react";
import { fetchBestBits, planBestBits, startBestBits } from "@/lib/bestBits";
import { thumbnailUrl } from "@/lib/mediaItemApi";
import { useQueue } from "@/lib/queue";
import { qk } from "@/lib/queryKeys";

const PLAY_EVENT = "media-server:play-item";

/**
 * Home's way into Best bits: every favourite chapter and the most replayed
 * part of every loved video, shuffled and played hands-free. Shows nothing
 * until there is something to play.
 */
export function BestBitsCard() {
  const { add, clear } = useQueue();
  const { data: bits = [] } = useQuery({ queryKey: qk.bestBits, queryFn: fetchBestBits, staleTime: 60_000 });
  if (bits.length === 0) return null;

  const videos = new Map(bits.map((bit) => [bit.itemId, bit]));
  const stills = [...videos.values()].slice(0, 4);

  function play() {
    const { order, clips } = planBestBits(bits);
    if (order.length === 0) return;
    clear();
    for (const id of order.slice(1)) {
      const bit = videos.get(id)!;
      add({ id, title: bit.title, thumbnailFile: bit.thumbnailFile, durationSeconds: bit.durationSeconds });
    }
    startBestBits(clips);
    window.dispatchEvent(new CustomEvent(PLAY_EVENT, { detail: order[0] }));
  }

  return (
    <section className="flex flex-wrap items-center gap-5 rounded-2xl border border-foreground/[0.06] bg-foreground/[0.025] p-4 md:p-5">
      <div className="flex -space-x-6">
        {stills.map((bit) => (
          <img
            key={bit.itemId}
            src={thumbnailUrl({ id: bit.itemId, thumbnailFile: bit.thumbnailFile }, "small")}
            alt=""
            loading="lazy"
            className="sensitive aspect-video w-24 rounded-lg object-cover ring-2 ring-background"
          />
        ))}
      </div>
      <div className="min-w-0 flex-1">
        <h2 className="flex items-center gap-2 text-lg font-bold tracking-[-0.01em]">
          <Sparkles className="size-4 text-primary" /> Best bits
        </h2>
        <p className="text-sm text-muted-foreground">
          {bits.length} {bits.length === 1 ? "clip" : "clips"} from {videos.size}{" "}
          {videos.size === 1 ? "video" : "videos"}: the chapters you favourited and the parts you can&rsquo;t stop replaying.
        </p>
      </div>
      <button
        type="button"
        onClick={play}
        className="flex items-center gap-2 rounded-full bg-foreground px-4 py-2 text-sm font-medium text-background transition-colors hover:bg-foreground/85"
      >
        <Play className="size-4 fill-current" /> Play
      </button>
    </section>
  );
}
