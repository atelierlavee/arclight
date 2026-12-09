// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { Link } from "@tanstack/react-router";
import { cn } from "@/lib/utils";

/**
 * Feed's two views: new videos in the library from who you follow, and
 * the release calendar of their StashDB scenes (what /releases was).
 */
export function FeedTabs({ view, className }: { view: "feed" | "calendar"; className?: string }) {
  const tab = (active: boolean) =>
    cn(
      "border-b-2 pb-1.5 text-xs font-semibold uppercase tracking-[0.25em] transition-colors",
      active ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
    );
  return (
    <nav aria-label="Feed" className={cn("flex justify-center gap-8", className)}>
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
    </nav>
  );
}
