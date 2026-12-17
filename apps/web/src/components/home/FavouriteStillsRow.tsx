// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ScrollRow } from "@/components/ScrollRow";
import { PhotoLightbox } from "@/components/PhotoLightbox";
import { thumbnailUrl } from "@/lib/mediaItemApi";
import { fetchFavouriteStills } from "@/lib/stillsApi";
import { qk } from "@/lib/queryKeys";

/**
 * A row of favourite stills on Home. Renders nothing until something has been
 * hearted, so a library without photos never shows an empty shelf.
 *
 * Reads the first page of the same query the Stills page pages through, under
 * its own key: the wall is an infinite query and this is a plain one, and
 * TanStack Query can't share one cache entry between the two shapes.
 */
export function FavouriteStillsRow() {
  const { data } = useQuery({
    queryKey: qk.stills.homeRow,
    queryFn: () => fetchFavouriteStills(1),
  });
  const [open, setOpen] = useState<number | null>(null);
  const photos = data?.photos.slice(0, 24) ?? [];
  if (photos.length === 0) return null;

  return (
    <>
      <ScrollRow
        title="Frames you couldn't let go of"
        itemCount={photos.length}
        action={
          <Link to="/stills" className="text-sm text-muted-foreground hover:text-foreground">
            See all
          </Link>
        }
      >
        {photos.map((photo, index) => (
          <button
            key={photo.id}
            type="button"
            onClick={() => setOpen(index)}
            aria-label={`Open still ${index + 1}`}
            className="shrink-0 overflow-hidden rounded-md ring-1 ring-border transition hover:ring-foreground/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <img src={thumbnailUrl(photo)} alt="" loading="lazy" className="h-40 w-auto object-cover md:h-48" />
          </button>
        ))}
      </ScrollRow>
      {open !== null && (
        <PhotoLightbox
          photos={photos}
          index={open}
          onIndexChange={setOpen}
          onClose={() => setOpen(null)}
          showAlbumLink
        />
      )}
    </>
  );
}
