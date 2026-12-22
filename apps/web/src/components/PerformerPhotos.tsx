// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useCallback, useMemo, useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Shuffle } from "lucide-react";
import { PhotoLightbox } from "@/components/PhotoLightbox";
import { thumbnailUrl } from "@/lib/mediaItemApi";
import { fetchPerformerPhotos, type Still } from "@/lib/stillsApi";
import { qk } from "@/lib/queryKeys";
import { cn } from "@/lib/utils";

/** Prints on the table: twelve on a wide screen, the first six on a phone. */
const ON_TABLE = 12;
const ON_PHONE = 6;

/**
 * A performer's photos as loose prints on a dark table: a dozen, each at its
 * own slight angle, that straighten and lift under the pointer. A fixed size
 * however many photos there are — a profile can have thousands, and a wall
 * that loaded more at every scroll kept the page from ever ending. The rest
 * are a click away: any print, or "Spread them all", opens the lightbox,
 * which pages through every one.
 *
 * Which prints land on the table changes with every visit, picked from the
 * first page. The photos come from the albums of their scenes — worked out
 * from who is in each album's video, so nothing needs tagging. Renders
 * nothing until there is at least one.
 */
export function PerformerPhotos({ performerId, name }: { performerId: number; name: string }) {
  const [open, setOpen] = useState<{ index: number; slideshow: boolean; shuffled: boolean } | null>(null);
  // One shuffle per visit, not per render.
  const [seed] = useState(() => Math.floor(Math.random() * 2 ** 31));

  const { data, isError, fetchNextPage, hasNextPage, isFetchingNextPage } = useInfiniteQuery({
    queryKey: qk.stills.performer(performerId),
    queryFn: ({ pageParam }) => fetchPerformerPhotos(performerId, pageParam),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.hasMore ? last.page + 1 : undefined),
  });
  const photos: Still[] = useMemo(() => data?.pages.flatMap((page) => page.photos) ?? [], [data]);
  const firstPage = data?.pages[0]?.photos;
  const prints = useMemo(() => pick(firstPage ?? [], ON_TABLE, seed), [firstPage, seed]);
  const more = Boolean(data?.pages[0]?.hasMore);

  const loadMore = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  if (isError || prints.length === 0) return null;

  const openAt = (photo: Still) =>
    setOpen({ index: Math.max(0, photos.findIndex((p) => p.id === photo.id)), slideshow: false, shuffled: false });

  return (
    <section aria-label={`Photos of ${name}`} className="mx-auto max-w-6xl">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight sm:text-2xl">Photos</h2>
          <p className="sensitive mt-1 text-sm text-muted-foreground">
            Stills of {name}, left out on the table. Every scene, every frame you kept.
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setOpen({ index: 0, slideshow: true, shuffled: false })}
            className="inline-flex min-h-10 items-center rounded-md border border-border px-3 text-sm hover:bg-accent"
          >
            {more || photos.length > prints.length ? "Spread them all" : "Slideshow"}
          </button>
          {photos.length > 2 && (
            <button
              type="button"
              onClick={() =>
                setOpen({ index: Math.floor(Math.random() * photos.length), slideshow: true, shuffled: true })
              }
              aria-label="Shuffle"
              className="inline-flex min-h-10 items-center gap-2 rounded-md border border-border px-3 text-sm hover:bg-accent"
            >
              <Shuffle className="size-4" />
              <span className="hidden sm:inline">Shuffle</span>
            </button>
          )}
        </div>
      </div>

      {/* The table. */}
      <div className="relative overflow-hidden rounded-2xl bg-[radial-gradient(ellipse_at_center,rgba(38,38,38,0.6),rgba(10,10,10,0.92))] px-6 py-10 ring-1 ring-white/5 sm:px-10 sm:py-14">
        <ul className="grid grid-cols-2 items-center gap-x-2 gap-y-4 sm:grid-cols-3 lg:grid-cols-4">
          {prints.map((photo, slot) => {
            const lay = layFor(photo.id, seed);
            return (
              <li
                key={photo.id}
                className={cn(
                  "relative flex justify-center [z-index:var(--z)] hover:z-30 focus-within:z-30",
                  slot >= ON_PHONE && "hidden sm:flex",
                )}
                style={{ "--z": lay.z } as React.CSSProperties}
              >
                <button
                  type="button"
                  onClick={() => openAt(photo)}
                  aria-label={`Open photo ${slot + 1}`}
                  style={{ "--lay": `translate(${lay.x}px, ${lay.y}px) rotate(${lay.turn}deg)` } as React.CSSProperties}
                  className={cn(
                    "block w-[88%] bg-neutral-100 p-1.5 pb-5 shadow-[0_10px_30px_-8px_rgba(0,0,0,0.8)] sm:p-2 sm:pb-7",
                    "[transform:var(--lay)] transition-[transform,box-shadow] duration-300 ease-out",
                    "hover:[transform:translateY(-10px)_scale(1.12)] hover:shadow-[0_28px_60px_-12px_rgba(0,0,0,0.9)]",
                    "focus-visible:[transform:translateY(-10px)_scale(1.12)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    "motion-reduce:transition-none",
                  )}
                >
                  <img
                    src={thumbnailUrl(photo)}
                    alt=""
                    loading="lazy"
                    className="block aspect-[4/5] w-full object-cover"
                  />
                </button>
              </li>
            );
          })}
        </ul>
      </div>

      {open && (
        <PhotoLightbox
          photos={photos}
          index={Math.min(open.index, photos.length - 1)}
          onIndexChange={(index) => setOpen((current) => (current ? { ...current, index } : current))}
          onClose={() => setOpen(null)}
          onReachEnd={loadMore}
          startSlideshow={open.slideshow}
          startShuffled={open.shuffled}
          showAlbumLink
        />
      )}
    </section>
  );
}

/** A small, stable pseudo-random number from two integers (0 ≤ n < 1). */
function noise(a: number, b: number): number {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x632be5ab, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h ^= h >>> 12;
  return ((h >>> 0) % 10_000) / 10_000;
}

/** How one print lies on the table: its tilt and how far it slid from its spot. */
function layFor(id: number, seed: number) {
  return {
    turn: Math.round((noise(id, seed) * 16 - 8) * 10) / 10,
    x: Math.round(noise(id, seed + 1) * 24 - 12),
    y: Math.round(noise(id, seed + 2) * 28 - 14),
    z: 1 + Math.floor(noise(id, seed + 3) * 10),
  };
}

/** `count` photos from the list, a different few each seed, in a stable order. */
function pick(photos: Still[], count: number, seed: number): Still[] {
  if (photos.length <= count) return photos;
  return [...photos].sort((a, b) => noise(a.id, seed) - noise(b.id, seed)).slice(0, count);
}
