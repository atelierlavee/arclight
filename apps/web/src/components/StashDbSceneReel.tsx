// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { ExternalLink, X } from "lucide-react";
import type { Release } from "@/lib/releasesApi";
import { cn } from "@/lib/utils";

/**
 * A sideways reel of StashDB scenes: the still, the title, and when, where
 * and who underneath, each opening on StashDB. The stills are StashDB's own,
 * hotlinked without a referrer. Each can be hidden from this profile.
 */
export function StashDbSceneReel({
  scenes,
  onHide,
  hideLabel = "Dismiss",
  size = "sm",
  bleed = false,
  grid = false,
}: {
  /** `owned` marks one already in the library (the calendar shows those too). */
  scenes: (Release & { owned?: boolean })[];
  onHide: (sceneId: string) => void;
  hideLabel?: string;
  /** "lg" for a page about these scenes; "sm" for a row among other things. */
  size?: "sm" | "lg";
  /** Run to the window's edges, for a full-bleed page. */
  bleed?: boolean;
  /** Wrap into a grid instead of scrolling sideways. */
  grid?: boolean;
}) {
  return (
    <ol
      className={cn(
        grid
          ? "grid grid-cols-2 gap-x-4 gap-y-6 md:grid-cols-3 lg:grid-cols-4"
          : cn(
              "scrollbar-hide flex snap-x overflow-x-auto",
              size === "lg" ? "gap-5" : "gap-3",
              bleed && "-mx-6 scroll-px-6 px-6 md:-mx-14 md:scroll-px-14 md:px-14",
            ),
      )}
    >
      {scenes.map((scene) => (
        <li
          key={scene.sceneId}
          className={cn(
            "group/release relative min-w-0",
            !grid && cn("shrink-0 snap-start", size === "lg" ? "w-72 md:w-80" : "w-56"),
          )}
        >
          <a href={scene.url} target="_blank" rel="noreferrer" className="block space-y-1.5">
            <span className="relative block aspect-video overflow-hidden rounded-lg bg-secondary">
              {scene.image && (
                <img
                  src={scene.image}
                  alt=""
                  loading="lazy"
                  referrerPolicy="no-referrer"
                  className={cn(
                    "sensitive size-full object-cover transition-transform duration-500 group-hover/release:scale-[1.03]",
                    scene.owned && "opacity-50 grayscale",
                  )}
                />
              )}
              {scene.owned && (
                <span className="absolute bottom-1.5 left-1.5 rounded-full bg-black/70 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-white">
                  In library
                </span>
              )}
              <ExternalLink className="absolute bottom-1.5 right-1.5 size-4 text-white opacity-0 drop-shadow group-hover/release:opacity-100" />
            </span>
            <span className={cn("sensitive block truncate font-semibold", size === "lg" ? "text-base" : "text-sm")}>
              {scene.title ?? "Untitled"}
            </span>
            <span className="sensitive block truncate text-xs text-muted-foreground">
              {[scene.date, scene.studio, scene.performers.join(", ")].filter(Boolean).join(" · ")}
            </span>
          </a>
          <button
            type="button"
            onClick={() => onHide(scene.sceneId)}
            aria-label={`${hideLabel} ${scene.title ?? "this scene"}`}
            title={hideLabel}
            className="absolute right-1.5 top-1.5 flex size-7 items-center justify-center rounded-full bg-black/60 text-white opacity-0 transition-opacity focus-visible:opacity-100 group-hover/release:opacity-100 pointer-coarse:opacity-100"
          >
            <X className="size-3.5" />
          </button>
        </li>
      ))}
    </ol>
  );
}
