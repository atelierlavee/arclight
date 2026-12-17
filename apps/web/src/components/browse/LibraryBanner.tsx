// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { MediaCardItem } from "@/components/MediaCard";
import { PreviewClip } from "@/components/PreviewClip";
import { useAppearance } from "@/lib/appearance";
import { backdropSize, framingStyle, thumbnailUrl } from "@/lib/mediaItemApi";
import { qk } from "@/lib/queryKeys";
import { cn } from "@/lib/utils";
import { openDetails } from "@/lib/appEvents";

/**
 * The top of the library: a short banner over the grid, not a page of its
 * own. One of the newest videos plays behind a gradient, with the library's
 * line and the count over it; the grid starts right below.
 *
 * The clip plays the whole time. Discreet mode keeps the still instead, as it
 * does for every other clip in the app. The still drifts in a slow pan and
 * zoom, so it is never dead while the clip loads or when discreet hides it.
 *
 * On scroll the picture moves at a fraction of the page's speed and fades,
 * so the text slides over it and the banner dissolves into the grid. Both
 * motions stop under reduced motion, from the OS or the Appearance panel.
 */
export function LibraryBanner({ docked = false }: { docked?: boolean }) {
  const { discreet } = useAppearance();
  const { data } = useQuery({
    queryKey: qk.mediaItems.browseReel("sort=newest"),
    queryFn: async () => {
      const response = await fetch("/api/media-items?sort=newest");
      if (!response.ok) throw new Error(`Failed to load: ${response.status}`);
      return (await response.json()) as { items: MediaCardItem[] };
    },
    staleTime: 60_000,
  });
  // One of the newest dozen, a different one each visit, held still while
  // the list refetches underneath.
  const [seed] = useState(() => Math.random());
  const videos = (data?.items ?? []).filter((item) => item.itemType === "video");
  const pool = videos.slice(0, 12);
  const opening = pool[Math.floor(seed * pool.length)];
  // The newest after the opening pick, for the strip along the bottom. Built
  // from the opening pick, not the one showing, so hovering a tile never
  // reshuffles the strip under the pointer.
  const fresh = videos.filter((item) => item.id !== opening?.id).slice(0, 5);
  // Hovering a Fresh tile puts it in the banner, and it stays there after
  // the pointer leaves, so it is still showing when you reach for Play.
  const [pickedId, setPickedId] = useState<number | null>(null);
  const feature = fresh.find((item) => item.id === pickedId) ?? opening;
  const mediaRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  useParallax(mediaRef, textRef);

  return (
    <section
      className={cn(
        // Out to the page edges and up under the masthead: PageBody's padding
        // is 1rem / 1.5rem at the sides and 1.5rem / 2rem on top. Once the
        // studio sidebar slides in beside it, it stops bleeding left and
        // narrows with the panel.
        "relative -mx-4 -mt-6 flex min-h-[70svh] overflow-hidden transition-[margin] duration-500 ease-out md:-mx-6 md:-mt-[calc(2rem+var(--masthead-room))] md:min-h-[max(74vh,560px)]",
        docked && "lg:ml-0",
      )}
    >
      <div ref={mediaRef} className="absolute inset-0 overflow-hidden will-change-transform">
        {/* The drift lives on a wrapper round the still and the clip both,
            so it carries on once the clip is playing; the still's own
            framing may already set a transform, and the two must stack. */}
        {feature && (
          // Keyed on the video, so a new pick fades in over a fresh start.
          // The fade and the drift are on separate elements: both are
          // `animation`, and on one element the second would cancel the first.
          <div key={feature.id} className="absolute inset-0 animate-fade-in">
            <div className="bl-kenburns absolute inset-0">
              <img
                src={thumbnailUrl(feature, backdropSize())}
                alt=""
                style={framingStyle(feature)}
                className="sensitive absolute inset-0 size-full object-cover"
              />
              {!discreet && <PreviewClip itemId={feature.id} />}
            </div>
          </div>
        )}
      </div>
      {/* One flat dark overlay over the video, so the words read. */}
      <div className="pointer-events-none absolute inset-0 bg-black/75" />
      {/* And at the foot only, a fade into the page so the banner does not
          end on a hard edge. */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-background to-transparent" />

      {/* The words centred over the video, the strip centred along its foot. */}
      <div className="relative flex w-full min-w-0 flex-col items-center gap-10 px-4 pb-8 pt-16 text-center md:px-6 md:pt-[calc(2.5rem+var(--masthead-room))]">
        <div className="flex flex-1 items-center justify-center">
          <div ref={textRef} className="flex max-w-3xl flex-col items-center space-y-7 will-change-transform">
            <div className="space-y-4">
              <h1 className="text-4xl font-black leading-[0.95] tracking-tighter text-white drop-shadow-[0_4px_24px_rgba(0,0,0,0.6)] md:text-6xl lg:text-5xl xl:text-6xl">
                <span className="bl-shimmer pr-[0.08em] italic">Sin</span> lives here
              </h1>
              {/* The line's own words, unchanged: the four desires lifted out in
                  white, the closing sentence set apart in the accent. */}
              <div className="space-y-4">
                <p className="text-balance text-base font-light leading-relaxed text-white/60 md:text-lg">
                  A locked room full of{" "}
                  <em className="font-medium not-italic text-white">sweat-soaked encounters</em>,{" "}
                  <em className="font-medium not-italic text-white">forbidden attractions</em>,{" "}
                  <em className="font-medium not-italic text-white">filthy imaginations</em>, and{" "}
                  <em className="font-medium not-italic text-white">pleasures you’d never confess</em>. From hidden
                  gems to all-time favourites, every last one stays locked in here with you.
                </p>
                <p className="flex items-center justify-center gap-3 text-sm font-medium italic tracking-wide text-primary md:text-base">
                  <span aria-hidden className="h-px w-8 bg-gradient-to-r from-transparent to-primary/70" />
                  Some hungers never get old.
                  <span aria-hidden className="h-px w-8 bg-gradient-to-l from-transparent to-primary/70" />
                </p>
              </div>
            </div>
          </div>
        </div>
        {fresh.length > 0 && (
          <FreshStrip items={fresh} activeId={feature?.id} onPick={setPickedId} />
        )}
      </div>
    </section>
  );
}

/** How much slower than the page the picture moves: 0 is fixed, 1 scrolls normally. */
const PARALLAX_LAG = 0.6;

function motionReduced() {
  const setting = document.documentElement.dataset.motion;
  return (
    setting === "reduced" ||
    setting === "none" ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * Holds the picture back as the page scrolls and fades it out over the
 * banner's own height. Written straight to the node's style inside one
 * animation frame per scroll, so scrolling never re-renders React.
 */
function useParallax(
  ref: React.RefObject<HTMLDivElement | null>,
  textRef: React.RefObject<HTMLDivElement | null>,
) {
  useEffect(() => {
    const node = ref.current;
    const text = textRef.current;
    if (!node) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      if (motionReduced()) {
        node.style.transform = "";
        node.style.opacity = "";
        if (text) {
          text.style.transform = "";
          text.style.opacity = "";
        }
        return;
      }
      const height = node.offsetHeight || 1;
      const scrolled = Math.min(Math.max(window.scrollY, 0), height);
      const progress = scrolled / height;
      // The picture hangs back and swells a little; the words rise a touch
      // faster than the page and go first, so the two visibly part.
      node.style.transform = `translate3d(0, ${scrolled * PARALLAX_LAG}px, 0) scale(${1 + progress * 0.12})`;
      node.style.opacity = String(1 - progress);
      if (text) {
        text.style.transform = `translate3d(0, ${-scrolled * 0.15}px, 0)`;
        text.style.opacity = String(Math.max(0, 1 - progress * 1.6));
      }
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [ref, textRef]);
}

/** The newest few, along the banner's foot. Hovering one shows it above. */
function FreshStrip({
  items,
  activeId,
  onPick,
}: {
  items: MediaCardItem[];
  activeId: number | undefined;
  onPick: (id: number) => void;
}) {
  return (
    <div className="flex max-w-full flex-col items-center space-y-3">
      <p className="text-[10px] font-semibold uppercase tracking-[0.3em] text-white/60">
        Just dropped
      </p>
      {/* Five fit side by side; on a phone they scroll. */}
      <div className="scrollbar-hide -my-2 flex max-w-full snap-x gap-2.5 overflow-x-auto py-2">
        {items.map((item) => (
          <FreshTile
            key={item.id}
            item={item}
            active={item.id === activeId}
            onPick={() => onPick(item.id)}
          />
        ))}
      </div>
    </div>
  );
}

function FreshTile({
  item,
  active,
  onPick,
}: {
  item: MediaCardItem;
  active: boolean;
  onPick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={() => openDetails(item.id)}
      onMouseEnter={onPick}
      onFocus={onPick}
      aria-current={active || undefined}
      aria-label={item.title}
      className="group w-32 shrink-0 snap-start text-left md:w-36 xl:w-40"
    >
      <div
        className={cn(
          "relative aspect-video overflow-hidden rounded-lg bg-white/5 ring-1 transition duration-300 group-hover:-translate-y-1",
          active
            ? "-translate-y-1 ring-2 ring-primary shadow-[0_12px_40px_-12px_var(--primary)]"
            : "ring-white/10 group-hover:ring-primary/60",
        )}
      >
        <img
          src={thumbnailUrl(item)}
          alt=""
          loading="lazy"
          style={framingStyle(item)}
          className="sensitive absolute inset-0 size-full object-cover transition duration-500 group-hover:scale-105"
        />
      </div>
    </button>
  );
}
