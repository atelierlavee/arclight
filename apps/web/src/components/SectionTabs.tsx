// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { Link, useRouterState } from "@tanstack/react-router";
import { sectionFor } from "@/lib/navData";
import { useIsOwner } from "@/lib/profile";
import { cn } from "@/lib/utils";

/**
 * The tabs of the section you're in (Library, Muses, Feed or You), in the
 * top bar beside the page's own actions, always in the same spot. Nothing
 * on a page that isn't one of a section's tabs.
 */
export function SectionTabs() {
  const location = useRouterState({ select: (state) => state.location });
  const isOwner = useIsOwner();
  const search = (location.search ?? {}) as Record<string, unknown>;
  const section = sectionFor(location.pathname, search);
  if (!section) return null;
  const tabs = section.tabs.filter((tab) => !tab.ownerOnly || isOwner);
  return (
    <nav aria-label={section.name} className="flex shrink-0 rounded-full bg-secondary p-0.5 text-sm ring-1 ring-border">
      {tabs.map((tab) => {
        const active = tab.active(location.pathname, search);
        return (
          <Link
            key={tab.label}
            to={tab.to}
            search={tab.search ?? {}}
            aria-current={active ? "page" : undefined}
            className={cn(
              "whitespace-nowrap rounded-full px-3 py-1 transition-colors",
              active ? "bg-background font-medium text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
