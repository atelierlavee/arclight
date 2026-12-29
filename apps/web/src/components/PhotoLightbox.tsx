// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useCallback, useEffect, useRef, useState, type ComponentProps } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Heart,
  Images,
  Maximize,
  Minimize,
  Pause,
  Play,
  Shuffle,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchAiStatus } from "@/lib/aiApi";
import { fetchSimilarPhotos } from "@/lib/visualApi";
import { cn } from "@/lib/utils";
import { qk } from "@/lib/queryKeys";
import { setPhotoFavourite } from "@/lib/stillsApi";
import {
  clampPan,
  isPannable,
  MAX_SCALE,
  MIN_SCALE,
  ZOOM_RESET,
  zoomAt,
  type ZoomState,
} from "@/lib/zoom";
import { FindInVideo } from "./FindInVideo";
import { Portal } from "./Portal";
import { useFocusTrap } from "@/lib/useFocusTrap";
import { pkey } from "@/lib/profileStorage";
import {
  nextSlideshowSpeed,
  readSlideshowSeconds,
  SLIDESHOW_SPEED_KEY,
} from "@/lib/slideshow";

export type LightboxPhoto = {
  id: number;
  title: string;
  /** Gallery mode: the heart's starting state. */
  isFavorite?: boolean;
  /** When set (and `showAlbumLink`), the viewer links back to the photo's album. */
  albumId?: number | null;
  albumTitle?: string | null;
};

/** How long one photo takes to dissolve into the next during a slideshow. */
const CROSSFADE_MS = 900;

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-reduced-motion: reduce)").matches
    : false;
}

/**
 * Full-screen photo viewer, shared by the in-video gallery strip and the
 * album page.
 *
 * Extracted rather than copied: the keyboard handling below is subtle enough
 * that two versions would drift, and the album page needs exactly the same
 * behaviour.
 *
 * Zoom, pan, the thumbnail strip, fullscreen and the slideshow are all §12.
 * The zoom maths lives in `lib/zoom` because it is the one part with a right
 * answer that can be checked without a browser; everything here is layout
 * and event plumbing.
 */
function PhotoLightboxView({
  photos,
  index,
  onIndexChange,
  onClose,
  onReachEnd,
  startSlideshow = false,
  startShuffled = false,
  showAlbumLink = false,
  onOpenSimilar,
  onLeave,
}: {
  photos: LightboxPhoto[];
  index: number;
  onIndexChange: (next: number) => void;
  onClose: () => void;
  /**
   * Called when stepping near the end of what's loaded, so the caller can
   * fetch more. Without it an album of 121 photos dead-ends at whatever the
   * first page happened to contain.
   */
  onReachEnd?: () => void;
  /** Open already playing the slideshow, fullscreen — the album page's Slideshow button. */
  startSlideshow?: boolean;
  /** Start the slideshow in shuffle order (the Stills wall's "Shuffle" button). */
  startShuffled?: boolean;
  /** Show "From <album>" for photos gathered from many albums. */
  showAlbumLink?: boolean;
  /** Opens a set of look-alike photos in place of these (visual search). */
  onOpenSimilar?: (photos: LightboxPhoto[], index: number) => void;
  /** Closes every layer of the viewer, when leaving for a video. */
  onLeave?: () => void;
}) {
  const [zoom, setZoom] = useState<ZoomState>(ZOOM_RESET);
  const [slideshow, setSlideshow] = useState(startSlideshow);
  const [shuffle, setShuffle] = useState(startShuffled);
  // Hearts changed in this viewer, by photo, over what the caller passed in.
  const [hearts, setHearts] = useState<Record<number, boolean>>({});
  // The photo being dissolved away during a slideshow crossfade.
  const [leaving, setLeaving] = useState<LightboxPhoto | null>(null);
  const shownRef = useRef<LightboxPhoto | null>(null);
  const queryClient = useQueryClient();
  const [slideshowSeconds, setSlideshowSeconds] = useState(readSlideshowSeconds);
  const [fullscreen, setFullscreen] = useState(false);
  const [showStrip, setShowStrip] = useState(false);
  // Visual search's More like this: photos from other albums that look like
  // this one. Offered only when the server has visual search on.
  const [showSimilar, setShowSimilar] = useState(false);
  const { data: aiStatus } = useQuery({ queryKey: qk.ai.status, queryFn: fetchAiStatus, staleTime: 60_000 });
  const similarOffered = Boolean(onOpenSimilar) && aiStatus?.visual === true;
  const containerRef = useRef<HTMLDivElement>(null);
  useFocusTrap(containerRef);
  const dragStart = useRef<{ x: number; y: number; panX: number; panY: number } | null>(
    null,
  );

  const step = useCallback(
    (delta: number) => onIndexChange((index + delta + photos.length) % photos.length),
    [index, photos.length, onIndexChange],
  );

  /** The frame the image is fitted into, for the pan bounds. */
  function frameSize() {
    const rect = containerRef.current?.getBoundingClientRect();
    return { width: rect?.width ?? 0, height: rect?.height ?? 0 };
  }

  // Changing photo resets the zoom. Carrying a 4× magnification of one
  // corner onto the next picture shows a different corner of a different
  // image, which reads as the viewer having lost the photo.
  useEffect(() => setZoom(ZOOM_RESET), [index]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        // Stops the detail modal's own Escape handler closing everything at
        // once — one press should close one layer. Zoom counts as a layer:
        // Escape backs out of a magnified view before it closes the viewer.
        event.stopPropagation();
        if (zoom.scale > MIN_SCALE) setZoom(ZOOM_RESET);
        else onClose();
        return;
      }
      if (event.key === "ArrowRight") step(1);
      if (event.key === "ArrowLeft") step(-1);
      if (event.key === "+" || event.key === "=")
        setZoom((current) =>
          zoomAt(current, current.scale * 1.5, { x: 0, y: 0 }, frameSize()),
        );
      if (event.key === "-")
        setZoom((current) =>
          zoomAt(current, current.scale / 1.5, { x: 0, y: 0 }, frameSize()),
        );
      if (event.key === "0") setZoom(ZOOM_RESET);
      if (event.key === " ") {
        event.preventDefault();
        setSlideshow((value) => !value);
      }
      if (event.key === "f") void toggleFullscreen();
      if (event.key === "s") setShuffle((value) => !value);
      if (event.key === "t") setShowStrip((value) => !value);
    }

    // Capture phase, so this runs before any window-level listener behind it.
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
    // `toggleFullscreen` and `frameSize` read refs and never change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, onClose, zoom.scale]);

  // Ask for more while there is still a little runway, so stepping forward
  // doesn't stall at the boundary.
  useEffect(() => {
    if (onReachEnd && index >= photos.length - 3) onReachEnd();
  }, [index, photos.length, onReachEnd]);

  // The slideshow advances on a timer that restarts with the index, so a
  // manual step mid-show gives you a full interval on the photo you chose
  // rather than whatever was left of the previous one.
  useEffect(() => {
    if (!slideshow || photos.length < 2) return;
    const timer = setTimeout(() => {
      if (!shuffle) return step(1);
      // Any photo but this one, so shuffle never looks like it stalled.
      const jump = 1 + Math.floor(Math.random() * (photos.length - 1));
      onIndexChange((index + jump) % photos.length);
    }, slideshowSeconds * 1000);
    return () => clearTimeout(timer);
  }, [slideshow, shuffle, slideshowSeconds, index, photos.length, step, onIndexChange]);

  // A slideshow dissolves from one photo to the next rather than cutting.
  // Only then: stepping by hand should answer at once.
  useEffect(() => {
    const previous = shownRef.current;
    shownRef.current = photos[index] ?? null;
    if (!slideshow || !previous || previous.id === photos[index]?.id || prefersReducedMotion()) return;
    setLeaving(previous);
    const timer = setTimeout(() => setLeaving(null), CROSSFADE_MS);
    return () => clearTimeout(timer);
    // Keyed on the photo shown, not the array, which grows as pages load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photos[index]?.id]);

  async function toggleHeart(photo: LightboxPhoto) {
    const next = !(hearts[photo.id] ?? photo.isFavorite ?? false);
    setHearts((current) => ({ ...current, [photo.id]: next }));
    try {
      await setPhotoFavourite(photo.id, next);
      void queryClient.invalidateQueries({ queryKey: qk.stills.all });
      void queryClient.invalidateQueries({ queryKey: qk.album.all });
    } catch {
      setHearts((current) => ({ ...current, [photo.id]: !next }));
    }
  }

  function cycleSlideshowSpeed() {
    const next = nextSlideshowSpeed(slideshowSeconds);
    setSlideshowSeconds(next);
    try {
      localStorage.setItem(pkey(SLIDESHOW_SPEED_KEY), String(next));
    } catch {
      // Remembering the speed is a convenience; the show still runs.
    }
  }

  // Started from the album page: go fullscreen straight away. The click
  // that opened the viewer is the user gesture the browser asks for.
  useEffect(() => {
    if (startSlideshow) void toggleFullscreen();
    // Once, on opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Zooming in stops the slideshow. Advancing away from a detail you just
  // magnified is the viewer overriding a deliberate action with a timer.
  useEffect(() => {
    if (zoom.scale > MIN_SCALE) setSlideshow(false);
  }, [zoom.scale]);

  useEffect(() => {
    const onChange = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await containerRef.current?.requestFullscreen();
    } catch {
      // Blocked by the browser. The viewer still works at window size.
    }
  }

  function handleWheel(event: React.WheelEvent) {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    // Measured from the centre of the frame, which is the origin the
    // transform is applied about.
    const origin = {
      x: event.clientX - rect.left - rect.width / 2,
      y: event.clientY - rect.top - rect.height / 2,
    };
    setZoom((current) =>
      zoomAt(
        current,
        // Exponential so each notch feels the same at every magnification —
        // a fixed step is imperceptible at 8× and violent at 1×.
        current.scale * Math.pow(1.0015, -event.deltaY),
        origin,
        { width: rect.width, height: rect.height },
      ),
    );
  }

  function handlePointerDown(event: React.PointerEvent) {
    if (!isPannable(zoom)) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragStart.current = {
      x: event.clientX,
      y: event.clientY,
      panX: zoom.x,
      panY: zoom.y,
    };
  }

  function handlePointerMove(event: React.PointerEvent) {
    const start = dragStart.current;
    if (!start) return;
    setZoom((current) =>
      clampPan(
        {
          scale: current.scale,
          x: start.panX + (event.clientX - start.x),
          y: start.panY + (event.clientY - start.y),
        },
        frameSize(),
      ),
    );
  }

  function endDrag(event: React.PointerEvent) {
    if (!dragStart.current) return;
    dragStart.current = null;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
  }

  const photo = photos[index];
  if (!photo) return null;

  // The neighbours, fetched by the browser but never shown. Stepping through
  // a gallery is the one time you know exactly what comes next, so waiting
  // for it to download is avoidable.
  const neighbours = [photos[index + 1], photos[index - 1]].filter(Boolean);

  const zoomed = zoom.scale > MIN_SCALE;
  const hearted = hearts[photo.id] ?? photo.isFavorite ?? false;
  // The slow pan and zoom, only while the slideshow plays unmagnified.
  const kenBurns = slideshow && !zoomed && !prefersReducedMotion();
  const drift = (id: number) =>
    kenBurns
      ? `ken-burns-${id % 2 === 0 ? "in" : "out"} ${slideshowSeconds + CROSSFADE_MS / 1000}s ease-out forwards`
      : undefined;
  const buttonClass =
    "flex size-9 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur-sm transition-colors hover:bg-black/80 disabled:opacity-40";

  return (
    <Portal>
      <div
        ref={containerRef}
        className="fixed inset-0 z-[60] flex items-center justify-center overflow-hidden bg-black/90 p-4"
        onClick={() => {
          // A click on the backdrop closes, but not while zoomed — there the
          // backdrop is where you have just been dragging, and closing the
          // viewer on pointer-up would be a trap.
          if (!zoomed) onClose();
        }}
        onWheel={handleWheel}
        role="dialog"
        aria-modal="true"
        aria-label="Photo"
      >
        {leaving && (
          <div
            key={`leaving-${leaving.id}`}
            aria-hidden
            className="pointer-events-none absolute inset-4 flex items-center justify-center"
            style={{ animation: `lightbox-fade-out ${CROSSFADE_MS}ms ease-in-out forwards` }}
          >
            <div className="flex h-full w-full items-center justify-center" style={{ animation: drift(leaving.id) }}>
              <img src={`/api/stream/${leaving.id}`} alt="" className="max-h-full max-w-full rounded object-contain" />
            </div>
          </div>
        )}
        <div
          key={photo.id}
          className="pointer-events-none absolute inset-4 flex items-center justify-center"
          style={leaving ? { animation: `lightbox-fade-in ${CROSSFADE_MS}ms ease-in-out` } : undefined}
        >
        <div className="flex h-full w-full items-center justify-center" style={{ animation: drift(photo.id) }}>
        {/* The full file, not the thumbnail. */}
        <img
          src={`/api/stream/${photo.id}`}
          alt={photo.title}
          draggable={false}
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => {
            e.stopPropagation();
            // Double-click toggles between fit and a useful magnification,
            // which is the gesture every image viewer shares.
            setZoom((current) =>
              current.scale > MIN_SCALE
                ? ZOOM_RESET
                : zoomAt(current, 2.5, { x: 0, y: 0 }, frameSize()),
            );
          }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          style={{
            transform: `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.scale})`,
            // Only while actually zoomed: a transition on every pan frame
            // makes dragging lag behind the pointer.
            transition: dragStart.current ? "none" : "transform 150ms ease-out",
            cursor: zoomed ? "grab" : "default",
          }}
          className="pointer-events-auto max-h-full max-w-full rounded object-contain"
        />
        </div>
        </div>

        {/* How long until the next photo. Keyed on the photo and the speed so
            the bar restarts with the timer it shows. */}
        {slideshow && photos.length > 1 && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 bg-white/10">
            <div
              key={`${index}-${slideshowSeconds}`}
              className="h-full origin-left bg-white/70"
              style={{ animation: `slideshow-progress ${slideshowSeconds}s linear forwards` }}
            />
          </div>
        )}

        {neighbours.map((neighbour) => (
          <link
            key={neighbour.id}
            rel="preload"
            as="image"
            href={`/api/stream/${neighbour.id}`}
          />
        ))}

        <div
          className="absolute right-4 top-4 flex items-center gap-2"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => void toggleHeart(photo)}
            aria-pressed={hearted}
            aria-label={hearted ? "Remove from favourite stills" : "Add to favourite stills"}
            title={hearted ? "Favourite still" : "Favourite this still"}
            className={buttonClass}
          >
            <Heart className={cn("size-4", hearted && "fill-current text-rose-400")} />
          </button>
          <button
            type="button"
            onClick={() =>
              setZoom((current) =>
                zoomAt(current, current.scale / 1.5, { x: 0, y: 0 }, frameSize()),
              )
            }
            disabled={zoom.scale <= MIN_SCALE}
            aria-label="Zoom out"
            title="Zoom out (−)"
            className={buttonClass}
          >
            <ZoomOut className="size-4" />
          </button>
          <button
            type="button"
            onClick={() =>
              setZoom((current) =>
                zoomAt(current, current.scale * 1.5, { x: 0, y: 0 }, frameSize()),
              )
            }
            disabled={zoom.scale >= MAX_SCALE}
            aria-label="Zoom in"
            title="Zoom in (+)"
            className={buttonClass}
          >
            <ZoomIn className="size-4" />
          </button>
          {photos.length > 1 && (
            <button
              type="button"
              onClick={() => setSlideshow((value) => !value)}
              aria-pressed={slideshow}
              aria-label={slideshow ? "Pause slideshow" : "Start slideshow"}
              title={slideshow ? "Pause slideshow (space)" : "Slideshow (space)"}
              className={buttonClass}
            >
              {slideshow ? (
                <Pause className="size-4" />
              ) : (
                <Play className="size-4" />
              )}
            </button>
          )}
          {photos.length > 2 && (
            <button
              type="button"
              onClick={() => setShuffle((value) => !value)}
              aria-pressed={shuffle}
              aria-label={shuffle ? "Shuffle on" : "Shuffle off"}
              title="Shuffle the slideshow (s)"
              className={cn(buttonClass, shuffle && "bg-white/25")}
            >
              <Shuffle className="size-4" />
            </button>
          )}
          {photos.length > 1 && (
            <button
              type="button"
              onClick={cycleSlideshowSpeed}
              aria-label={`Slideshow speed: ${slideshowSeconds} seconds a photo`}
              title="Seconds per photo — click to change"
              className={cn(buttonClass, "w-auto px-2.5 text-xs tabular-nums")}
            >
              {slideshowSeconds}s
            </button>
          )}
          {similarOffered && (
            <button
              type="button"
              onClick={() => setShowSimilar((value) => !value)}
              aria-pressed={showSimilar}
              aria-label="More like this"
              title="More like this"
              className={cn(buttonClass, showSimilar && "bg-white/25")}
            >
              <Images className="size-4" />
            </button>
          )}
          {aiStatus?.visual === true && !slideshow && (
            <FindInVideo key={photo.id} photoId={photo.id} className={buttonClass} onLeave={onLeave ?? onClose} />
          )}
          <button
            type="button"
            onClick={() => void toggleFullscreen()}
            aria-label={fullscreen ? "Exit fullscreen" : "Fullscreen"}
            title="Fullscreen (f)"
            className={buttonClass}
          >
            {fullscreen ? (
              <Minimize className="size-4" />
            ) : (
              <Maximize className="size-4" />
            )}
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close photo"
            className={buttonClass}
          >
            <X className="size-5" />
          </button>
        </div>

        {showSimilar && onOpenSimilar && (
          <SimilarStrip photoId={photo.id} onOpen={onOpenSimilar} />
        )}

        {showAlbumLink && photo.albumId != null && (
          <Link
            to="/album/$albumId"
            params={{ albumId: String(photo.albumId) }}
            onClick={(e) => {
              e.stopPropagation();
              onClose();
            }}
            className="absolute bottom-5 left-4 max-w-[60vw] truncate rounded-full bg-black/60 px-3 py-1.5 text-xs text-white backdrop-blur-sm hover:bg-black/80"
          >
            From {photo.albumTitle ?? "its album"}
          </Link>
        )}

        {photos.length > 1 && (
          <>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                step(-1);
              }}
              aria-label="Previous photo"
              className="absolute left-4 top-1/2 flex size-11 -translate-y-1/2 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur-sm transition-colors hover:bg-black/80"
            >
              <ChevronLeft className="size-6" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                step(1);
              }}
              aria-label="Next photo"
              className="absolute right-4 top-1/2 flex size-11 -translate-y-1/2 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur-sm transition-colors hover:bg-black/80"
            >
              <ChevronRight className="size-6" />
            </button>

            <div
              className="absolute inset-x-0 bottom-0 flex flex-col items-center gap-2 pb-4"
              onClick={(e) => e.stopPropagation()}
            >
              {showStrip && (
                <div className="flex max-w-[min(100%,60rem)] gap-1.5 overflow-x-auto rounded-lg bg-black/70 p-2 backdrop-blur-sm">
                  {photos.map((entry, entryIndex) => (
                    <button
                      key={entry.id}
                      type="button"
                      onClick={() => onIndexChange(entryIndex)}
                      aria-label={`Show photo ${entryIndex + 1}`}
                      aria-current={entryIndex === index ? "true" : undefined}
                      className={cn(
                        "size-14 shrink-0 overflow-hidden rounded transition-opacity",
                        entryIndex === index
                          ? "ring-2 ring-white"
                          : "opacity-60 hover:opacity-100",
                      )}
                    >
                      <img
                        src={`/api/media-items/${entry.id}/thumbnail`}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        className="size-full object-cover"
                      />
                    </button>
                  ))}
                </div>
              )}

              <button
                type="button"
                onClick={() => setShowStrip((value) => !value)}
                aria-expanded={showStrip}
                className="rounded-full bg-black/70 px-3 py-1 text-xs text-white backdrop-blur-sm transition-colors hover:bg-black/90"
              >
                {index + 1} / {photos.length}
              </button>
            </div>
          </>
        )}
      </div>
    </Portal>
  );
}

/**
 * The lightbox. With visual search on, More like this swaps in a set of
 * look-alike photos from other albums; closing that set (Escape, ×) comes
 * back to the photos it was opened from, at the same one.
 */
export function PhotoLightbox(props: ComponentProps<typeof PhotoLightboxView>) {
  const [similar, setSimilar] = useState<{ photos: LightboxPhoto[]; index: number } | null>(null);
  const openSimilar = (photos: LightboxPhoto[], index: number) => setSimilar({ photos, index });
  if (similar) {
    return (
      <PhotoLightboxView
        key={`similar-${similar.photos[0]?.id ?? 0}`}
        photos={similar.photos}
        index={similar.index}
        onIndexChange={(index) => setSimilar((s) => (s ? { ...s, index } : s))}
        onClose={() => setSimilar(null)}
        showAlbumLink
        onOpenSimilar={openSimilar}
        onLeave={props.onClose}
      />
    );
  }
  return <PhotoLightboxView key="main" {...props} onOpenSimilar={openSimilar} />;
}

/** Look-alike photos from other albums, as a strip of thumbnails. */
function SimilarStrip({
  photoId,
  onOpen,
}: {
  photoId: number;
  onOpen: (photos: LightboxPhoto[], index: number) => void;
}) {
  const { data: similar, isLoading } = useQuery({
    queryKey: qk.searchVisual.similarPhotos(photoId),
    queryFn: () => fetchSimilarPhotos(photoId),
    staleTime: 5 * 60_000,
  });
  return (
    <div
      className="absolute inset-x-0 bottom-16 flex justify-center px-4"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex max-w-[min(100%,60rem)] items-center gap-1.5 overflow-x-auto rounded-lg bg-black/70 p-2 backdrop-blur-sm">
        <span className="shrink-0 px-1 text-[11px] font-medium uppercase tracking-wider text-white/70">
          More like this
        </span>
        {isLoading && <span className="px-2 text-xs text-white/60">Looking…</span>}
        {!isLoading && !similar?.length && (
          <span className="px-2 text-xs text-white/60">Nothing alike yet</span>
        )}
        {similar?.map((entry, entryIndex) => (
          <button
            key={entry.id}
            type="button"
            onClick={() => onOpen(similar, entryIndex)}
            aria-label={`Open ${entry.albumTitle ?? entry.title}`}
            title={entry.albumTitle ?? entry.title}
            className="size-14 shrink-0 overflow-hidden rounded opacity-80 transition-opacity hover:opacity-100"
          >
            <img
              src={`/api/media-items/${entry.id}/thumbnail?w=320`}
              alt=""
              loading="lazy"
              decoding="async"
              className="size-full object-cover"
            />
          </button>
        ))}
      </div>
    </div>
  );
}
