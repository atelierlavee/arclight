// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { EyeOff, X } from "lucide-react";
import { ChannelsViewSwitch } from "@/components/channels/ChannelsViewSwitch";
import { PreviewClip } from "@/components/PreviewClip";
import { useAppearance } from "@/lib/appearance";
import { openWatchPage } from "@/lib/appEvents";
import { initialSlots, nextSwap, peepTileCount } from "@/lib/peepWall";
import { qk } from "@/lib/queryKeys";
import type { MediaCardItem } from "@/components/MediaCard";

/** How often one tile cuts to another video. */
const SWAP_MS = 3500;
/** Videos drawn per visit; the wall cycles through these. */
const POOL_SIZE = 100;
/** One empty pool for every render, so "nothing yet" doesn't relayout forever. */
const NO_ITEMS: MediaCardItem[] = [];

async function fetchPool(seed: number): Promise<MediaCardItem[]> {
  const params = new URLSearchParams({
    type: "video",
    sort: "random",
    seed: String(seed),
    pageSize: String(POOL_SIZE),
  });
  const res = await fetch(`/api/media-items?${params}`);
  if (!res.ok) throw new Error(`Failed to load: ${res.status}`);
  return ((await res.json()) as { items: MediaCardItem[] }).items;
}

function useViewportWidth(): number {
  const [width, setWidth] = useState(() => window.innerWidth);
  useEffect(() => {
    const onResize = () => setWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return width;
}

/**
 * The peep wall: the whole library at once, as a wall of silent keyholes.
 *
 * Every tile loops a scene's preview, and every few seconds one of them cuts
 * to something else, so the wall never settles. Tap a keyhole to step through
 * it into the full scene.
 *
 * Built only from the previews the scan already cuts (low-res and silent),
 * so a dozen at once is light enough for a laptop and still works on a phone,
 * where the wall drops to eight. The pool comes from /api/media-items, so it
 * holds only what the library shows, and discreet mode turns the whole wall
 * off rather than blurring twelve moving boxes.
 *
 * Channels' "Wall" view: the set is switched off (unmounted) while this is
 * up, so the only thing moving is the previews, and none of them has sound.
 */
export function PeepWall() {
  const { discreet } = useAppearance();
  // A new shuffle every visit: the wall is meant to surprise.
  const seed = useMemo(() => Math.floor(Math.random() * 1_000_000), []);
  const { data: pool = NO_ITEMS, isLoading } = useQuery({
    queryKey: qk.peepWall(seed),
    queryFn: () => fetchPool(seed),
    enabled: !discreet,
    staleTime: Infinity,
  });

  const width = useViewportWidth();
  const { columns, rows } = peepTileCount(width);
  const count = columns * rows;

  const [broken, setBroken] = useState<Set<number>>(() => new Set());
  const usable = useMemo(() => pool.map((item) => item.id).filter((id) => !broken.has(id)), [pool, broken]);
  const titles = useMemo(() => new Map(pool.map((item) => [item.id, item.title])), [pool]);

  const [slots, setSlots] = useState<number[]>([]);
  const lastSlot = useRef<number | null>(null);

  // Lay the wall out once the pool arrives, and again when the grid resizes.
  useEffect(() => {
    setSlots((current) => {
      const kept = current.filter((id) => usable.includes(id)).slice(0, count);
      const fill = initialSlots(usable.filter((id) => !kept.includes(id)), count - kept.length);
      const next = [...kept, ...fill];
      // Same layout: keep the same array, so React has nothing to redo.
      return next.length === current.length && next.every((id, i) => id === current[i]) ? current : next;
    });
  }, [usable, count]);

  // The shifting: one tile at a time, paused while the tab is hidden.
  useEffect(() => {
    if (discreet || slots.length === 0) return;
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      setSlots((current) => {
        const swap = nextSwap(current, usable, lastSlot.current);
        if (!swap) return current;
        lastSlot.current = swap.slot;
        const next = [...current];
        next[swap.slot] = swap.id;
        return next;
      });
    }, SWAP_MS);
    return () => window.clearInterval(timer);
  }, [discreet, slots.length, usable]);

  /** A tile whose preview won't load is replaced at once, not left black. */
  function retire(id: number) {
    setBroken((set) => new Set(set).add(id));
  }

  return (
    <div className="fixed inset-0 z-40 select-none overflow-hidden bg-black text-white">
      {discreet ? (
        <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
          <EyeOff className="size-8 text-white/50" />
          <p className="text-2xl font-black tracking-tight">Every keyhole is covered.</p>
          <p className="max-w-sm text-sm text-white/60">
            The peep wall stays dark in discreet mode. Turn discreet mode off to look.
          </p>
        </div>
      ) : !isLoading && usable.length === 0 ? (
        <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
          <p className="text-2xl font-black tracking-tight">Nothing to peep at. Yet.</p>
          <p className="max-w-sm text-sm text-white/60">
            Previews are cut as videos are scanned. Once the scan has caught up, the wall fills itself.
          </p>
        </div>
      ) : (
        <div
          className="grid h-full w-full gap-px bg-black"
          style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))` }}
        >
          {slots.map((id, slot) => (
            <button
              // Keyed by slot and id together: a swap remounts only that tile.
              key={`${slot}-${id}`}
              type="button"
              onClick={() => openWatchPage(id, { autoPlay: true })}
              aria-label={`Play ${titles.get(id) ?? "this scene"}`}
              className="group relative overflow-hidden bg-neutral-950"
            >
              <PreviewClip itemId={id} onError={() => retire(id)} />
              <span className="sensitive pointer-events-none absolute inset-x-0 bottom-0 line-clamp-1 bg-gradient-to-t from-black/80 to-transparent px-3 pb-2 pt-6 text-left text-xs font-medium opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
                {titles.get(id)}
              </span>
            </button>
          ))}
        </div>
      )}

      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between bg-gradient-to-b from-black/70 to-transparent p-4">
        <div>
          <h1 className="text-lg font-black uppercase tracking-[0.3em]">Peep wall</h1>
          <p className="text-xs text-white/60">Every keyhole in the house. Pick one.</p>
        </div>
        <div className="flex items-center gap-2">
          <ChannelsViewSwitch view="wall" />
          <Link
            to="/"
            aria-label="Close the peep wall"
            className="pointer-events-auto flex size-10 items-center justify-center rounded-full bg-black/60 backdrop-blur transition-colors hover:bg-black/80"
          >
            <X className="size-5" />
          </Link>
        </div>
      </div>
    </div>
  );
}
