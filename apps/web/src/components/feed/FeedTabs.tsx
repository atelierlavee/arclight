// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { Link } from "@tanstack/react-router";
import { cn } from "@/lib/utils";

/**
 * Feed's views on a phone: new videos in the library from who you follow,
 * the release calendar of their StashDB scenes (what /releases was), and
 * Wanted. Wider screens have the same tabs in the top bar (SectionTabs).
 */
export function FeedTabs({ view, className }: { view: "feed" | "calendar" | "wanted"; className?: string }) {
  const tab = (active: boolean) =>
    cn(
      "border-b-2 pb-1.5 text-xs font-semibold uppercase tracking-[0.25em] transition-colors",
      active ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
    );
  return (
    <nav aria-label="Feed" className={cn("flex justify-center gap-8 md:hidden", className)}>
      <Link to="/feed" search={{}} className={tab(view === "feed")} aria-current={view === "feed" ? "page" : undefined}>
        Your feed
      </Link>
      <Link
        to="/feed"
        search={{ view: "calendar" }}
        className={tab(view === "calendar")}
        aria-current={view === "calendar" ? "page" : undefined}
      >
        Released
      </Link>
      <Link to="/wanted" className={tab(view === "wanted")} aria-current={view === "wanted" ? "page" : undefined}>
        Wanted
      </Link>
    </nav>
  );
}
