// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Heart, Presentation, Shuffle } from "lucide-react";
import { PhotoLightbox } from "@/components/PhotoLightbox";
import { thumbnailUrl } from "@/lib/mediaItemApi";
import type { Still, StillsPage } from "@/lib/stillsApi";

/**
 * A masonry wall of photos with the lightbox behind it — Gallery mode's
 * Stills page and a performer's Photos both use it.
 *
 * Columns rather than a grid, so each still keeps its own shape: these are
 * the photos you chose to keep, and cropping them square would cut away the
 * part you hearted. Pages load as the end of the wall scrolls into view, and
 * the lightbox asks for more as it nears the end of what is loaded, so a
 * slideshow over hundreds of stills never dead-ends.
 */
export function StillsWall({
  queryKey,
  fetchPage,
  empty,
  showAlbumLink = true,
  label,
  heading,
}: {
  queryKey: readonly unknown[];
  fetchPage: (page: number) => Promise<StillsPage>;
  empty: React.ReactNode;
  showAlbumLink?: boolean;
  /** Names the wall for screen readers. */
  label: string;
  /** Shown above the wall only once there are photos — a section that hides when empty. */
  heading?: React.ReactNode;
}) {
  const [open, setOpen] = useState<{ index: number; slideshow: boolean; shuffled: boolean } | null>(null);
  const sentinel = useRef<HTMLDivElement>(null);

  const { data, isLoading, isError, fetchNextPage, hasNextPage, isFetchingNextPage } = useInfiniteQuery({
    queryKey,
    queryFn: ({ pageParam }) => fetchPage(pageParam),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.hasMore ? last.page + 1 : undefined),
  });
  const photos: Still[] = useMemo(() => data?.pages.flatMap((page) => page.photos) ?? [], [data]);

  const loadMore = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  useEffect(() => {
    const target = sentinel.current;
    if (!target || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) loadMore();
    });
    observer.observe(target);
    return () => observer.disconnect();
  }, [loadMore]);

  if (isLoading) {
    return (
      <div role="status" aria-label="Loading photos" className="columns-2 gap-2 sm:columns-3 lg:columns-5">
        {Array.from({ length: 10 }, (_, i) => (
          <div key={i} className="mb-2 animate-pulse rounded-md bg-muted" style={{ height: 120 + (i % 3) * 60 }} />
        ))}
      </div>
    );
  }
  if (isError) return <p className="text-sm text-muted-foreground">Couldn't load these photos.</p>;
  if (photos.length === 0) return <>{empty}</>;

  return (
    <section aria-label={label}>
      {heading}
      <div className="mb-4 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setOpen({ index: 0, slideshow: true, shuffled: false })}
          className="inline-flex min-h-10 items-center gap-2 rounded-md border border-border px-3 text-sm hover:bg-accent"
        >
          <Presentation className="size-4" />
          Slideshow
        </button>
        {photos.length > 2 && (
          <button
            type="button"
            onClick={() =>
              setOpen({ index: Math.floor(Math.random() * photos.length), slideshow: true, shuffled: true })
            }
            className="inline-flex min-h-10 items-center gap-2 rounded-md border border-border px-3 text-sm hover:bg-accent"
          >
            <Shuffle className="size-4" />
            Shuffle
          </button>
        )}
      </div>

      <div className="columns-2 gap-2 sm:columns-3 lg:columns-5">
        {photos.map((photo, index) => (
          <button
            key={photo.id}
            type="button"
            onClick={() => setOpen({ index, slideshow: false, shuffled: false })}
            aria-label={`Open photo ${index + 1}`}
            className="group relative mb-2 block w-full break-inside-avoid overflow-hidden rounded-md ring-1 ring-border transition hover:ring-foreground/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <img src={thumbnailUrl(photo)} alt="" loading="lazy" className="block w-full" />
            {photo.isFavorite && (
              <Heart
                aria-hidden
                className="absolute right-2 top-2 size-4 fill-rose-400 text-rose-400 opacity-0 drop-shadow transition-opacity group-hover:opacity-100"
              />
            )}
          </button>
        ))}
      </div>
      <div ref={sentinel} aria-hidden className="h-8" />

      {open && (
        <PhotoLightbox
          photos={photos}
          index={Math.min(open.index, photos.length - 1)}
          onIndexChange={(index) => setOpen((current) => (current ? { ...current, index } : current))}
          onClose={() => setOpen(null)}
          onReachEnd={loadMore}
          startSlideshow={open.slideshow}
          startShuffled={open.shuffled}
          showAlbumLink={showAlbumLink}
        />
      )}
    </section>
  );
}
