// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Play, X } from "lucide-react";
import type { MediaCardItem } from "../MediaCard";
import { PreviewClip } from "../PreviewClip";
import { dismissPick, fetchTastePicks, reasonLine, undoDismiss, type TastePick } from "@/lib/tasteApi";
import { framingStyle, thumbnailUrl } from "@/lib/mediaItemApi";
import { qk } from "@/lib/queryKeys";
import { useToast } from "@/lib/toast";
import { cn, formatDuration } from "@/lib/utils";

type Open = (id: number, autoPlay: boolean) => void;

/** Picks on the row; the server is asked for a few more, to refill after a "Not for me". */
const SHOWN = 8;

/**
 * "Made for tonight": the taste engine's picks (lib/tasteApi.ts), each with
 * the one line that says why. "Not for me" on a card takes it away and
 * teaches the engine; the toast can take it back.
 *
 * Renders nothing until the engine knows this profile well enough — a row
 * of guesses would be worse than no row.
 */
export function MadeForTonight({
  onOpen,
  preview,
  skip = [],
}: {
  onOpen: Open;
  preview: boolean;
  /** Videos the page already leads with, left out here. */
  skip?: number[];
}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [hovered, setHovered] = useState<number | null>(null);
  const { data } = useQuery({ queryKey: qk.taste.picks, queryFn: () => fetchTastePicks(SHOWN + 6) });

  const refresh = () => void queryClient.invalidateQueries({ queryKey: qk.taste.all });
  const dismiss = useMutation({
    mutationFn: dismissPick,
    onMutate: (id) => {
      queryClient.setQueryData<{ ready: boolean; items: TastePick[] }>(qk.taste.picks, (old) =>
        old ? { ...old, items: old.items.filter((item) => item.id !== id) } : old,
      );
    },
    onSuccess: (_data, id) => {
      toast({
        title: "Noted. Fewer like that.",
        action: { label: "Undo", onClick: () => void undoDismiss(id).then(refresh) },
      });
      refresh();
    },
    onError: refresh,
  });

  const picks = (data?.items ?? []).filter((item) => !skip.includes(item.id)).slice(0, SHOWN);
  if (!data?.ready || picks.length < 3) return null;

  return (
    <section aria-labelledby="made-for-tonight" className="relative px-6 py-14 md:px-14 md:py-16">
      <div className="mb-8 space-y-2">
        <p className="flex items-center gap-3 text-xs font-semibold uppercase tracking-[0.3em] text-primary">
          <span className="h-px w-8 bg-primary/60" />
          Made for tonight
        </p>
        <h2 id="made-for-tonight" className="text-3xl font-black tracking-tight md:text-4xl">
          Picked for your appetite
        </h2>
      </div>

      <ul className="-mx-6 flex snap-x scroll-px-6 gap-4 overflow-x-auto px-6 pb-2 [scrollbar-width:none] md:-mx-14 md:scroll-px-14 md:px-14">
        {picks.map((item) => (
          <li key={item.id} className="w-64 shrink-0 snap-start md:w-72">
            <Card
              item={item}
              preview={preview && hovered === item.id}
              onHover={(on) => setHovered(on ? item.id : null)}
              onOpen={onOpen}
              onDismiss={() => dismiss.mutate(item.id)}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

function Card({
  item,
  preview,
  onHover,
  onOpen,
  onDismiss,
}: {
  item: TastePick;
  preview: boolean;
  onHover: (on: boolean) => void;
  onOpen: Open;
  onDismiss: () => void;
}) {
  const card = item as MediaCardItem;
  return (
    <div className="group relative" onMouseEnter={() => onHover(true)} onMouseLeave={() => onHover(false)}>
      <button type="button" onClick={() => onOpen(item.id, false)} className="block w-full text-left">
        <span className="relative block aspect-video overflow-hidden rounded-sm bg-secondary ring-1 ring-border transition group-hover:ring-primary/50">
          <img
            src={thumbnailUrl(card)}
            alt=""
            loading="lazy"
            style={framingStyle(card)}
            className="sensitive size-full object-cover transition-transform duration-700 group-hover:scale-105"
          />
          {preview && <PreviewClip itemId={item.id} />}
          <span className="absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-transparent" />
          <span className="absolute bottom-2 right-2 flex size-8 items-center justify-center rounded-full bg-white text-black opacity-0 transition-opacity group-hover:opacity-100">
            <Play className="ml-0.5 size-3.5 fill-current" />
          </span>
        </span>
        <span className="mt-2.5 block space-y-0.5">
          <span className="sensitive block truncate text-[10px] font-bold uppercase tracking-[0.2em] text-primary/90">
            {reasonLine(item.reason)}
          </span>
          <span className="sensitive line-clamp-2 text-sm font-bold leading-snug">{item.title}</span>
          <span className="sensitive block truncate text-xs text-muted-foreground/80">
            {[item.performers?.slice(0, 2).map((p) => p.name).join(", "), formatDuration(item.durationSeconds)]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </span>
      </button>
      <button
        type="button"
        onClick={onDismiss}
        aria-label={`Not for me: ${item.title}`}
        title="Not for me"
        className={cn(
          "absolute right-2 top-2 flex size-7 items-center justify-center rounded-full bg-black/60 text-white/85 backdrop-blur-sm transition",
          "hover:bg-black/80 hover:text-white focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          "md:opacity-0 md:group-hover:opacity-100",
        )}
      >
        <X className="size-3.5" />
      </button>
    </div>
  );
}
