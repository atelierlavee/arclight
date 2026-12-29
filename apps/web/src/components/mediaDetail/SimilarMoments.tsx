// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { qk } from "@/lib/queryKeys";
import { formatTimestamp } from "@/lib/scrubSprite";
import { cn } from "@/lib/utils";
import { fetchMatchingPhotos, fetchSimilarMoments, type MomentHit, type NoMatch } from "@/lib/visualApi";
import { useGalleryTotal } from "../GalleryStrip";
import { PhotoLightbox } from "../PhotoLightbox";
import { FrameThumb } from "../visualRows";
import type { MomentTrail } from "./useMomentTrail";

/** How tall the pictures in the strip are; a portrait video's is narrower, not taller. */
const TILE_HEIGHT = 96;
const TILE_MAX_WIDTH = 172;

const EMPTY_TEXT: Record<NoMatch, string> = {
  notIndexed: "This video's picture hasn't been read yet. It is done in the background; try again later.",
  noVideo: "Nothing alike yet",
  noPhotos: "None of this video's photos have been read yet.",
  nothing: "Nothing alike yet",
};

function tileWidth(moment: MomentHit): number {
  if (!moment.frame) return TILE_MAX_WIDTH;
  return Math.min(TILE_MAX_WIDTH, Math.round((TILE_HEIGHT * moment.frame.width) / moment.frame.height));
}

/**
 * More like this moment: a strip over the foot of the paused video with
 * frames from other videos that look like the one on screen, one per video.
 * Inside the player's own frame, so it is there in fullscreen too.
 */
export function SimilarMoments({
  itemId,
  atSeconds,
  performers,
  onPick,
  onClose,
}: {
  itemId: number;
  atSeconds: number;
  performers: { id: number; name: string }[];
  onPick: (moments: MomentHit[], index: number) => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<"moments" | "photos">("moments");
  const [performerId, setPerformerId] = useState<number | null>(null);
  const [openPhoto, setOpenPhoto] = useState<number | null>(null);
  const hasPhotos = useGalleryTotal(itemId) > 0;

  const similar = useQuery({
    queryKey: qk.searchVisual.similarMoments(itemId, atSeconds, performerId),
    queryFn: () => fetchSimilarMoments(itemId, atSeconds, performerId),
    staleTime: 5 * 60_000,
  });
  const matching = useQuery({
    queryKey: qk.searchVisual.matchingPhotos(itemId, atSeconds),
    queryFn: () => fetchMatchingPhotos(itemId, atSeconds),
    enabled: tab === "photos",
    staleTime: 5 * 60_000,
  });
  const moments = similar.data?.moments ?? [];
  const photos = matching.data?.photos ?? [];

  // Escape closes the strip, not the video. In the capture phase, ahead of
  // the player's own listener; the photo viewer over it handles its own.
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });
  const viewerOpen = openPhoto !== null;
  useEffect(() => {
    if (viewerOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopImmediatePropagation();
      onCloseRef.current();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [viewerOpen]);

  function showPhoto(index: number) {
    // The viewer is drawn on the page, which fullscreen hides.
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    setOpenPhoto(index);
  }

  const chip = (active: boolean) =>
    cn(
      "shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors",
      active ? "bg-white text-black" : "bg-white/10 text-white/80 hover:bg-white/20",
    );
  const note = (text: string) => <p className="flex items-center px-1 text-xs text-white/60">{text}</p>;

  return (
    <div
      role="dialog"
      aria-label="More like this moment"
      className="absolute inset-x-0 bottom-0 z-30 space-y-2.5 bg-black/85 p-3 text-white backdrop-blur-md"
    >
      <div className="flex items-center gap-3">
        <div className="scrollbar-hide flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto">
          <button type="button" aria-pressed={tab === "moments"} onClick={() => setTab("moments")} className={chip(tab === "moments")}>
            More like this moment
          </button>
          {hasPhotos && (
            <button type="button" aria-pressed={tab === "photos"} onClick={() => setTab("photos")} className={chip(tab === "photos")}>
              Matching photos
            </button>
          )}
          {tab === "moments" && performers.length > 0 && (
            <>
              <span aria-hidden className="mx-1 h-4 w-px shrink-0 bg-white/20" />
              <button type="button" aria-pressed={performerId === null} onClick={() => setPerformerId(null)} className={chip(performerId === null)}>
                Everyone
              </button>
              {performers.map((performer) => (
                <button
                  key={performer.id}
                  type="button"
                  aria-pressed={performerId === performer.id}
                  onClick={() => setPerformerId(performer.id)}
                  className={chip(performerId === performer.id)}
                >
                  {performer.name}
                </button>
              ))}
            </>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          title="Close (Esc)"
          className="flex size-7 shrink-0 items-center justify-center rounded-full transition-colors hover:bg-white/20"
        >
          <X className="size-4" />
        </button>
      </div>

      <div className="flex min-h-[8.5rem] items-start gap-3 overflow-x-auto pb-1">
        {tab === "moments" ? (
          <>
            {similar.isLoading && note("Looking…")}
            {similar.data && moments.length === 0 && note(EMPTY_TEXT[similar.data.reason ?? "nothing"])}
            {moments.map((moment, index) => {
              const cast = (moment.performers ?? []).map((p) => p.name).join(", ");
              return (
                <button
                  key={moment.id}
                  type="button"
                  onClick={() => onPick(moments, index)}
                  title={`${moment.title}, at ${formatTimestamp(moment.atSeconds)}`}
                  style={{ width: Math.max(112, tileWidth(moment)) }}
                  className="shrink-0 text-left opacity-90 transition-opacity hover:opacity-100"
                >
                  <span className="relative block">
                    {moment.frame ? (
                      <FrameThumb frame={moment.frame} width={tileWidth(moment)} />
                    ) : (
                      <span className="block rounded-md bg-white/10" style={{ height: TILE_HEIGHT }} />
                    )}
                    <span className="absolute bottom-1 left-1 rounded bg-black/75 px-1 text-[10px] tabular-nums">
                      {formatTimestamp(moment.atSeconds)}
                    </span>
                  </span>
                  <span className="mt-1 block truncate text-[11px] font-medium">{moment.title}</span>
                  {cast && <span className="block truncate text-[11px] text-white/55">{cast}</span>}
                </button>
              );
            })}
          </>
        ) : (
          <>
            {matching.isLoading && note("Looking…")}
            {matching.data && photos.length === 0 && note(EMPTY_TEXT[matching.data.reason ?? "nothing"])}
            {photos.map((photo, index) => (
              <button
                key={photo.id}
                type="button"
                onClick={() => showPhoto(index)}
                aria-label={`Open ${photo.title}`}
                className="h-32 shrink-0 overflow-hidden rounded-md bg-white/10 opacity-90 transition-opacity hover:opacity-100"
              >
                <img
                  src={`/api/media-items/${photo.id}/thumbnail?w=320`}
                  alt=""
                  loading="lazy"
                  className="sensitive h-full w-auto max-w-none"
                />
              </button>
            ))}
          </>
        )}
      </div>

      {openPhoto !== null && (
        <PhotoLightbox
          photos={photos}
          index={openPhoto}
          onIndexChange={setOpenPhoto}
          onClose={() => setOpenPhoto(null)}
        />
      )}
    </div>
  );
}

/** The strip folded away: where you are in its moments, and the way to the ones either side. */
export function MomentTrailBar({
  trail,
  visible,
  onStep,
  onEnd,
}: {
  trail: MomentTrail;
  visible: boolean;
  onStep: (delta: 1 | -1) => void;
  onEnd: () => void;
}) {
  const button =
    "flex size-7 items-center justify-center rounded-full transition-colors hover:bg-white/20 disabled:opacity-30 disabled:hover:bg-transparent";
  return (
    <div
      className={cn(
        "absolute bottom-24 left-4 z-20 flex items-center gap-1 rounded-full bg-black/70 p-1 text-xs text-white backdrop-blur-sm transition-opacity duration-300",
        visible ? "opacity-100" : "pointer-events-none opacity-0",
      )}
    >
      <button type="button" aria-label="Previous moment" title="Previous moment" disabled={trail.index === 0} onClick={() => onStep(-1)} className={button}>
        <ChevronLeft className="size-4" />
      </button>
      <span className="whitespace-nowrap tabular-nums">
        Moment {trail.index + 1} of {trail.moments.length}
      </span>
      <button
        type="button"
        aria-label="Next moment"
        title="Next moment"
        disabled={trail.index === trail.moments.length - 1}
        onClick={() => onStep(1)}
        className={button}
      >
        <ChevronRight className="size-4" />
      </button>
      <button type="button" aria-label="Stop following moments" title="Stop; the video keeps playing" onClick={onEnd} className={button}>
        <X className="size-3.5" />
      </button>
    </div>
  );
}
