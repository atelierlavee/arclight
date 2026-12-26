// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { Link, useRouter, useRouterState } from "@tanstack/react-router";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { needsOwnHistoryButtons, useHistoryReach } from "@/lib/navHistory";
import { cn } from "@/lib/utils";
import { useIsOwner } from "@/lib/profile";
import { BrandLogo, BrandMark } from "./BrandLogo";
import { sectionNamed } from "@/lib/navData";

/**
 * Plain words, no boxes: the current page is the brighter one, with a short
 * accent rule under it. TanStack's Link marks itself `data-status="active"`.
 */
const linkClass = cn(
  "relative flex h-9 items-center whitespace-nowrap text-sm font-medium text-muted-foreground transition-colors hover:text-foreground",
  "after:absolute after:inset-x-0 after:-bottom-0.5 after:mx-auto after:h-0.5 after:w-4 after:rounded-full after:bg-primary after:opacity-0 after:transition-opacity",
  "data-[status=active]:text-foreground data-[status=active]:after:opacity-100",
);
const lit = "text-foreground after:opacity-100";

/**
 * The app's navigation on a tablet or wider: the brand and the main places
 * along the top bar. Phones get the same places in a drawer (Sidebar).
 */
export function TopNav() {
  const isOwner = useIsOwner();

  return (
    // `contents`: the logo and the links are each placed by the bar's own
    // layout, which moves them between its two shapes.
    <div className="contents">
      <div className="masthead-logo flex shrink-0 items-center gap-3">
        <HistoryButtons />
        <Link to="/" aria-label="Home" data-flip className="flex shrink-0 items-center">
          {/* Folded into the slim bar, the wordmark alone, scaled down from its
              left edge so it has room above and below inside the 60px bar
              rather than filling it edge to edge. */}
          <span className="flex origin-left scale-[0.78] transition-[scale] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-data-[expanded]/bar:scale-100 motion-reduce:transition-none">
            {/* The full wordmark where there's room for it beside the links:
                always as the masthead, from `lg` in the slim bar. */}
            <span className="flex lg:hidden group-data-[expanded]/bar:hidden">
              <BrandMark animated />
            </span>
            <span className="hidden lg:flex group-data-[expanded]/bar:flex">
              {/* The tagline under the wordmark as the masthead only. */}
              <BrandLogo size="masthead" animated taglineClassName="mb-2 hidden group-data-[expanded]/bar:block" />
            </span>
          </span>
        </Link>
      </div>

      <nav
        aria-label="Main"
        data-flip
        className="masthead-nav flex min-w-0 items-center gap-4 lg:gap-6"
      >
        <Link to="/" className={linkClass} activeOptions={{ exact: true }}>
          Home
        </Link>
        <SectionLink section="Feed" label="Feed" />
        <SectionLink section="Library" label="Library" />
        <SectionLink section="Muses" label="Muses" />
        <Link to="/channels" className={linkClass}>
          Channels
        </Link>
        {isOwner && (
          <Link to="/inbox" className={linkClass}>
            Inbox
          </Link>
        )}
      </nav>
    </div>
  );
}

/**
 * A main link with its section's pages in a small menu under it, opened by
 * hovering or by tabbing onto it. The link itself still goes to the first
 * page, and it's lit on any of the section's pages.
 */
function SectionLink({ section: name, label }: { section: string; label: string }) {
  const location = useRouterState({ select: (state) => state.location });
  const isOwner = useIsOwner();
  const search = (location.search ?? {}) as Record<string, unknown>;
  const section = sectionNamed(name);
  const tabs = section.tabs.filter((tab) => !tab.ownerOnly || isOwner);
  const first = tabs[0];
  const inSection = tabs.some((tab) => tab.active(location.pathname, search));
  return (
    <div className="group/menu relative">
      <Link to={first.to} search={first.search ?? {}} className={cn(linkClass, "gap-1", inSection && lit)}>
        {label}
        {/* Says there's a menu; turns over while it's open. */}
        <ChevronDown
          aria-hidden
          className="size-3.5 opacity-60 transition-transform duration-200 group-hover/menu:rotate-180 group-focus-within/menu:rotate-180"
        />
      </Link>
      {/* pt-3 bridges the gap, so moving down onto the menu keeps it open. */}
      <div className="invisible absolute left-1/2 top-full z-40 -translate-x-1/2 pt-3 opacity-0 transition-opacity duration-150 group-hover/menu:visible group-hover/menu:opacity-100 group-focus-within/menu:visible group-focus-within/menu:opacity-100">
        <nav
          aria-label={section.name}
          className="flex min-w-44 flex-col divide-y divide-white/[0.06] rounded-xl bg-popover/95 py-1 shadow-2xl ring-1 ring-white/5 backdrop-blur-xl"
        >
          {tabs.map((tab) => {
            const active = tab.active(location.pathname, search);
            return (
              <Link
                key={tab.label}
                to={tab.to}
                search={tab.search ?? {}}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "whitespace-nowrap px-5 py-2.5 text-sm transition-colors",
                  active ? "font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {tab.label}
              </Link>
            );
          })}
        </nav>
      </div>
    </div>
  );
}

const arrowClass =
  "flex size-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-30";

/**
 * Back and forward, for where there is no browser around the app to give
 * them: the Mac app's window and a home-screen install. ⌘[ and ⌘] do the
 * same in the Mac app (its History menu).
 */
export function HistoryButtons() {
  const router = useRouter();
  const { canGoBack, canGoForward } = useHistoryReach();
  if (!needsOwnHistoryButtons()) return null;
  return (
    <div className="masthead-history flex shrink-0 items-center gap-0.5">
      <button
        type="button"
        onClick={() => router.history.back()}
        disabled={!canGoBack}
        aria-label="Back"
        title="Back (⌘[)"
        className={arrowClass}
      >
        <ChevronLeft className="size-5" />
      </button>
      <button
        type="button"
        onClick={() => router.history.forward()}
        disabled={!canGoForward}
        aria-label="Forward"
        title="Forward (⌘])"
        className={arrowClass}
      >
        <ChevronRight className="size-5" />
      </button>
    </div>
  );
}
