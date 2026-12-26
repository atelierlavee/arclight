// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Play } from "lucide-react";
import { PreviewClip } from "@/components/PreviewClip";
import { useAppearance } from "@/lib/appearance";
import { openWatchPage } from "@/lib/appEvents";
import { qk } from "@/lib/queryKeys";
import type { MediaCardItem } from "@/components/MediaCard";

/** How long each scene gets before the cut, and how many make one pass. */
export const SIZZLE_SLICE_MS = 6000;
export const SIZZLE_CLIPS = 10;

/**
 * One day's shuffle: the reel cuts in a different order tomorrow but holds
 * still across a visit, so coming back to the page doesn't reshuffle it.
 */
function daySeed(): number {
  const now = new Date();
  return now.getFullYear() * 1000 + Math.floor((now.getTime() - new Date(now.getFullYear(), 0, 0).getTime()) / 86_400_000);
}

async function fetchReelItems(performer: string, seed: number): Promise<MediaCardItem[]> {
  const params = new URLSearchParams({
    performer,
    type: "video",
    sort: "random",
    seed: String(seed),
    // A few spares, for scenes whose preview isn't made yet.
    pageSize: String(SIZZLE_CLIPS + 4),
  });
  const res = await fetch(`/api/media-items?${params}`);
  if (!res.ok) throw new Error(`Failed to load: ${res.status}`);
  return ((await res.json()) as { items: MediaCardItem[] }).items;
}

/**
 * The reel's player: steps through `ids`, a slice of each preview at a time,
 * and loops. A clip with no preview yet is skipped rather than left black.
 * Exported for the hover card, which plays a shorter cut of the same thing.
 */
export function useSizzleSequence(ids: number[], sliceMs = SIZZLE_SLICE_MS, active = true, limit = SIZZLE_CLIPS) {
  const [broken, setBroken] = useState<Set<number>>(() => new Set());
  const playable = useMemo(() => ids.filter((id) => !broken.has(id)).slice(0, limit), [ids, broken, limit]);
  const [index, setIndex] = useState(0);

  useEffect(() => {
    if (!active || playable.length < 2) return;
    const timer = window.setTimeout(() => setIndex((i) => (i + 1) % playable.length), sliceMs);
    return () => window.clearTimeout(timer);
  }, [active, index, playable.length, sliceMs]);

  const current = playable.length > 0 ? playable[index % playable.length] : null;
  return {
    current,
    position: playable.length > 0 ? index % playable.length : 0,
    count: playable.length,
    skip: (id: number) => setBroken((set) => new Set(set).add(id)),
  };
}

/**
 * A performer's sizzle reel: a minute of their scenes in this library, one
 * hot slice after another, cut from the previews the scan already made.
 *
 * Silent because the previews are (they're encoded without audio). Left out
 * entirely in discreet mode — the whole point is motion and skin, and a
 * blurred reel would just be a flickering box drawing the eye. The list
 * comes from /api/media-items, so it holds only what the library shows.
 */
export function SizzleReel({ performerId, name }: { performerId: number; name: string }) {
  const { discreet } = useAppearance();
  const seed = useMemo(daySeed, []);
  const { data: items = [] } = useQuery({
    queryKey: qk.performers.sizzle(performerId, seed),
    queryFn: () => fetchReelItems(name, seed),
    enabled: !discreet,
    staleTime: 10 * 60_000,
  });
  const ids = useMemo(() => items.map((item) => item.id), [items]);
  const { current, position, count, skip } = useSizzleSequence(ids, SIZZLE_SLICE_MS, !discreet);

  // One scene isn't a reel. Two is the least that cuts.
  if (discreet || ids.length < 2 || current === null) return null;
  const title = items.find((item) => item.id === current)?.title ?? "";

  return (
    <section className="mx-auto max-w-5xl space-y-6" aria-label={`Sizzle reel: ${name}`}>
      <div className="space-y-3">
        <h2 className="flex items-center gap-3 text-xs font-semibold uppercase tracking-[0.35em] text-primary">
          <span className="h-px w-8 bg-primary/60" />
          Sizzle reel
        </h2>
        <p className="text-sm text-muted-foreground">
          A minute of <span className="sensitive">{name}</span>, one hot second after another. Tap to take the scene.
        </p>
      </div>

      <button
        type="button"
        onClick={() => openWatchPage(current, { autoPlay: true })}
        aria-label={`Play ${title}`}
        className="group relative block aspect-video w-full overflow-hidden rounded-2xl bg-black ring-1 ring-white/10"
      >
        {/* Keyed by id so each cut starts its clip from the top. */}
        <PreviewClip key={current} itemId={current} onError={() => skip(current)} />
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-transparent" />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-between gap-4 p-4 text-left text-white">
          <span className="sensitive line-clamp-1 text-sm font-medium drop-shadow">{title}</span>
          <span className="flex shrink-0 items-center gap-1.5 rounded-full bg-black/60 px-3 py-1 text-xs backdrop-blur transition-colors group-hover:bg-primary">
            <Play className="size-3.5" /> Play scene
          </span>
        </div>
        {/* Where in the reel you are: one tick per scene. */}
        <div className="pointer-events-none absolute inset-x-4 top-3 flex gap-1">
          {Array.from({ length: count }, (_, i) => (
            <span key={i} className={`h-0.5 flex-1 rounded-full ${i === position ? "bg-white" : "bg-white/30"}`} />
          ))}
        </div>
      </button>
    </section>
  );
}

/**
 * A few seconds of the reel over a performer's hover card: four quick cuts
 * across the banner. Waits a beat before loading, so sweeping the pointer
 * across a row of faces doesn't fire a burst of video requests. Follows the
 * same switches as a tile's hover preview: off with hover previews off, and
 * off in discreet mode.
 */
export function HoverSizzle({ performerId, name }: { performerId: number; name: string }) {
  const { discreet, hoverPreview } = useAppearance();
  const allowed = hoverPreview && !discreet;
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!allowed) return;
    const timer = window.setTimeout(() => setArmed(true), 600);
    return () => window.clearTimeout(timer);
  }, [allowed]);
  const seed = useMemo(daySeed, []);
  const { data: items = [] } = useQuery({
    queryKey: qk.performers.sizzle(performerId, seed),
    queryFn: () => fetchReelItems(name, seed),
    enabled: allowed && armed,
    staleTime: 10 * 60_000,
  });
  const ids = useMemo(() => items.map((item) => item.id), [items]);
  const { current, skip } = useSizzleSequence(ids, 2500, allowed && armed, 4);
  if (!allowed || !armed || current === null) return null;
  return <PreviewClip key={current} itemId={current} onError={() => skip(current)} />;
}

/**
 * The sizzle reel as a backdrop: the same minute of cuts, filling whatever
 * `relative isolate` box it's put in, darkened and fading into the page the
 * way a performer's cover is, so the words over it stay readable.
 *
 * Left out in discreet mode, and with fewer than two scenes (one isn't a
 * reel), when the box simply keeps whatever is behind it.
 */
export function SizzleBackdrop({ performerId, name, light }: { performerId: number; name: string; light: boolean }) {
  const { discreet } = useAppearance();
  const seed = useMemo(daySeed, []);
  const { data: items = [] } = useQuery({
    queryKey: qk.performers.sizzle(performerId, seed),
    queryFn: () => fetchReelItems(name, seed),
    enabled: !discreet,
    staleTime: 10 * 60_000,
  });
  const ids = useMemo(() => items.map((item) => item.id), [items]);
  const { current, skip } = useSizzleSequence(ids, SIZZLE_SLICE_MS, !discreet);
  if (discreet || ids.length < 2 || current === null) return null;
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 -z-10">
      <div className="absolute inset-0 bg-black">
        {/* Keyed by id so each cut starts its clip from the top. */}
        <PreviewClip key={current} itemId={current} onError={() => skip(current)} className="grayscale" />
        <div className={light ? "absolute inset-0 bg-background/60" : "absolute inset-0 bg-black/75"} />
      </div>
      <div className="absolute inset-0 bg-gradient-to-b from-background/70 via-transparent to-background" />
    </div>
  );
}
