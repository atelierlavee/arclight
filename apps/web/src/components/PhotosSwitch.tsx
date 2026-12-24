// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { Link } from "@tanstack/react-router";
import { cn } from "@/lib/utils";

/** Library's Photos tab: the photo sets, or the stills you've hearted. */
export function PhotosSwitch({ current }: { current: "albums" | "stills" }) {
  const item = (active: boolean) =>
    cn(
      "whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs transition-colors",
      active ? "bg-background font-medium text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
    );
  return (
    <nav aria-label="Photos" className="flex shrink-0 rounded-full bg-secondary p-0.5 ring-1 ring-border">
      <Link to="/albums" className={item(current === "albums")} aria-current={current === "albums" ? "page" : undefined}>
        Albums
      </Link>
      <Link to="/stills" className={item(current === "stills")} aria-current={current === "stills" ? "page" : undefined}>
        Favourites
      </Link>
    </nav>
  );
}
