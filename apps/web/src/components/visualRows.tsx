// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { formatTimestamp } from "@/lib/scrubSprite";
import type { FrameTile, MomentHit, PhotoHit } from "@/lib/visualApi";

/**
 * How visual-search results are drawn, in ⌘K and under Ask's answers: a
 * photo as its thumbnail and album, a moment as the very frame it was found
 * in plus the video and the time it opens at.
 */

/**
 * The frame, cut out of the video's seek-bar sprite with a background
 * offset and scaled to `width`: no extra image is made or fetched beyond
 * the sprite the player already uses.
 */
export function FrameThumb({ frame, width }: { frame: FrameTile; width: number }) {
  const scale = width / frame.width;
  return (
    <span
      className="relative block shrink-0 overflow-hidden rounded-md bg-secondary"
      style={{ width, height: Math.round(frame.height * scale) }}
    >
      <span
        aria-hidden
        // A background isn't an <img>, so discreet mode has to be told to blur it.
        className="discreet-background absolute left-0 top-0 block origin-top-left"
        style={{
          width: frame.width,
          height: frame.height,
          backgroundImage: `url("${frame.url}")`,
          backgroundPosition: `-${frame.x}px -${frame.y}px`,
          backgroundRepeat: "no-repeat",
          transform: `scale(${scale})`,
        }}
      />
    </span>
  );
}

export function PhotoRowContent({ photo }: { photo: PhotoHit }) {
  return (
    <>
      <span className="size-14 shrink-0 overflow-hidden rounded-md bg-secondary">
        <img
          src={`/api/media-items/${photo.id}/thumbnail?w=320`}
          alt=""
          loading="lazy"
          className="size-full object-cover"
        />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{photo.albumTitle ?? photo.title}</span>
        {photo.albumTitle && (
          <span className="block truncate text-[11px] text-muted-foreground">{photo.title}</span>
        )}
      </span>
    </>
  );
}

export function MomentRowContent({ moment }: { moment: MomentHit }) {
  const cast = (moment.performers ?? []).map((p) => p.name).join(", ");
  return (
    <>
      {moment.frame ? (
        <FrameThumb frame={moment.frame} width={112} />
      ) : (
        <span className="aspect-video w-28 shrink-0 rounded-md bg-secondary" />
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate font-semibold leading-tight">{moment.title}</span>
        <span className="mt-1 flex min-w-0 items-baseline gap-x-3 text-xs">
          <span className="shrink-0 font-medium tabular-nums text-foreground">
            at {formatTimestamp(moment.atSeconds)}
          </span>
          {cast && <span className="min-w-0 truncate font-semibold text-primary">{cast}</span>}
        </span>
      </span>
    </>
  );
}
