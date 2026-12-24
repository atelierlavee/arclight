// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

/**
 * What the top bar's navigation and the phone drawer share besides
 * components: the library's links and library health.
 */

import { Heart, Images, Map as MapIcon, Tag, Tv } from "lucide-react";
import { useLibraryStats } from "@/lib/statsApi";

/** The ways into the library besides Browse, folded under it. */
export const LIBRARY_LINKS = [
  { to: "/map", label: "Map", icon: MapIcon },
  { to: "/albums", label: "Albums", icon: Images },
  { to: "/stills", label: "Stills", icon: Heart },
  { to: "/series", label: "Series", icon: Tv },
  { to: "/tags", label: "Tags", icon: Tag },
] as const;

/** Pages that count as being "in" the library, besides Browse itself. */
export function isLibrarySubpage(pathname: string): boolean {
  return ["/map", "/albums", "/album/", "/stills", "/series", "/tags"].some((prefix) => pathname.startsWith(prefix));
}

/** You: Sins and Activity, one place with two tabs. */
export function isYouPage(pathname: string): boolean {
  return ["/sins", "/diary"].includes(pathname);
}

/**
 * The library's health, worded and linked by what is wrong.
 *
 * Missing files have a page built to act on them, so that is where the link
 * goes when there are any. With only duplicates, the list in settings is
 * where to look.
 */
export function useLibraryHealth() {
  const { data: health } = useLibraryStats();
  const issues = health ? health.videoMissing + health.videoDuplicateGroups : 0;
  const missing = !!health && health.videoMissing > 0;
  const label = !health
    ? "Library health"
    : health.videoMissing > 0 && health.videoDuplicateGroups > 0
      ? `${issues} library issues`
      : health.videoMissing > 0
        ? `${health.videoMissing} missing`
        : health.videoDuplicateGroups > 0
          ? `${health.videoDuplicateGroups} duplicate${health.videoDuplicateGroups === 1 ? "" : "s"}`
          : "Library healthy";
  const link = missing
    ? ({ to: "/missing" } as const)
    : ({ to: "/settings", search: { tab: "library" } } as const);
  return { issues, missing, label, link };
}
