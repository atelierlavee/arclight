// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

/**
 * What the top bar's navigation and the phone drawer share besides
 * components: the library's links and library health.
 */

import { FolderTree, Images, Map as MapIcon, Tv } from "lucide-react";
import { useLibraryStats } from "@/lib/statsApi";

/** The ways into the library besides Browse, folded under it on a phone. */
export const LIBRARY_LINKS = [
  { to: "/map", label: "Map", icon: MapIcon },
  { to: "/albums", label: "Photos", icon: Images },
  { to: "/series", label: "Series", icon: Tv },
  { to: "/folders", label: "Folders", icon: FolderTree },
] as const;

/** Pages that count as being "in" the library, besides Browse itself. */
export function isLibrarySubpage(pathname: string): boolean {
  return ["/map", "/albums", "/album/", "/stills", "/series", "/folders"].some((prefix) => pathname.startsWith(prefix));
}

/** You: Sins and Activity, one place with two tabs. */
export function isYouPage(pathname: string): boolean {
  return ["/sins", "/diary"].includes(pathname);
}

export type SectionTab = {
  label: string;
  to: "/browse" | "/map" | "/albums" | "/series" | "/folders" | "/performers" | "/studios" | "/feed" | "/wanted" | "/sins" | "/diary";
  search?: { view?: "calendar" };
  /** Whether this tab is the page you're on. */
  active: (pathname: string, search: Record<string, unknown>) => boolean;
  ownerOnly?: boolean;
};

/**
 * Each section's pages: a menu under its link in the top bar on a wider
 * screen (You's are in the profile menu), tabs on a phone's own pages.
 * Every page has a place somewhere, so nothing needs ⌘K to be found.
 */
export const SECTIONS: { name: string; tabs: SectionTab[] }[] = [
  {
    name: "Library",
    tabs: [
      { label: "Videos", to: "/browse", active: (p) => p === "/browse" },
      { label: "Map", to: "/map", active: (p) => p === "/map" },
      { label: "Photos", to: "/albums", active: (p) => p === "/albums" || p === "/stills" },
      { label: "Series", to: "/series", active: (p) => p === "/series" },
      { label: "Folders", to: "/folders", active: (p) => p === "/folders", ownerOnly: true },
    ],
  },
  {
    name: "Muses",
    tabs: [
      { label: "Muses", to: "/performers", active: (p) => p === "/performers" },
      { label: "Studios", to: "/studios", active: (p) => p === "/studios" },
    ],
  },
  {
    name: "Feed",
    tabs: [
      { label: "Your feed", to: "/feed", active: (p, s) => p === "/feed" && s.view !== "calendar" },
      { label: "Released", to: "/feed", search: { view: "calendar" }, active: (p, s) => p === "/feed" && s.view === "calendar" },
      { label: "Wanted", to: "/wanted", active: (p) => p === "/wanted" },
    ],
  },
  {
    name: "You",
    tabs: [
      { label: "Sins", to: "/sins", active: (p) => p === "/sins" },
      { label: "Activity", to: "/diary", active: (p) => p === "/diary" },
    ],
  },
];

/** The section whose tabs this page shows, if it is one of a section's pages. */
export function sectionFor(pathname: string, search: Record<string, unknown>): { name: string; tabs: SectionTab[] } | null {
  return SECTIONS.find((section) => section.tabs.some((tab) => tab.active(pathname, search))) ?? null;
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

/** A section's pages by its name, for the top bar's menus. */
export function sectionNamed(name: string): { name: string; tabs: SectionTab[] } {
  const section = SECTIONS.find((candidate) => candidate.name === name);
  if (!section) throw new Error(`No section called ${name}`);
  return section;
}
