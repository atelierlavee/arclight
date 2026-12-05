// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { pkey } from "@/lib/profileStorage";
import { useEffect, useState } from "react";
import { getRouteApi, useNavigate } from "@tanstack/react-router";
import { Search, X } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { MediaGrid, type GridSource } from "@/components/MediaGrid";
import { PageScope } from "@/lib/appearance";
import { writeSortPreference } from "@/lib/sortPreference";
import { FilterChips } from "@/components/FilterBar";
import { SaveSearchButton } from "@/components/SaveSearchButton";
import {
  filtersFromSearch,
  filtersToSearch,
  hasActiveFilters,
  type Filters,
} from "@/lib/filters";
import { PageRibbon } from "@/components/PageRibbon";
import { PageBody } from "@/components/PageBody";
import {
  SidebarSeparator,
  StudioSidebar,
  TagSidebar,
  WatchedSidebar,
} from "@/components/browse/StudioSidebar";

const routeApi = getRouteApi("/browse");

/**
 * Search the library from the page itself. Enter runs it as a global search
 * (the grid's `q`); clearing the box and pressing Enter drops it.
 */
function LibrarySearch({ initial }: { initial?: string }) {
  const navigate = useNavigate();
  const [value, setValue] = useState(initial ?? "");
  useEffect(() => setValue(initial ?? ""), [initial]);
  return (
    <form
      role="search"
      onSubmit={(event) => {
        event.preventDefault();
        const next = value.trim();
        void navigate({
          to: "/browse",
          search: (current) => ({ ...current, q: next || undefined, page: undefined }),
        });
      }}
      className="group flex w-full max-w-md items-center gap-2.5 rounded-full bg-foreground/[0.06] px-4 py-2.5 ring-1 ring-white/10 backdrop-blur transition focus-within:bg-foreground/[0.09] focus-within:ring-primary/60"
    >
      <Search className="size-4 shrink-0 text-muted-foreground transition-colors group-focus-within:text-primary" />
      <input
        type="search"
        value={value}
        onChange={(event) => setValue(event.target.value)}
        placeholder="Search titles, performers, studios, tags"
        aria-label="Search the library"
        className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
      />
    </form>
  );
}

/**
 * A short, stable fingerprint of a browse view's search params.
 *
 * Sorted so the same view hashes the same however its URL was written, and
 * hashed (FNV-1a) rather than stored as-is so typed search text stays out of
 * sessionStorage.
 */
function hashView(search: Record<string, unknown>): string {
  const text = JSON.stringify(
    Object.keys(search)
      .filter((key) => search[key] !== undefined)
      .sort()
      .map((key) => [key, search[key]]),
  );
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

export function BrowsePage() {
  const search = routeApi.useSearch();
  const {
    tag,
    performer,
    studio,
    kind,
    collectionId,
    q,
    sort,
    year,
    month,
  } = search;
  const filters = filtersFromSearch(search as Record<string, unknown>);
  const navigate = useNavigate();

  // Keyed on every search param, not a hand-kept list of them: a list missed
  // the filter-bar filters, so two different filtered views shared one saved
  // position. Hashed so a search's text is never written to storage.
  const scrollKey = `browse-scroll:${hashView(search)}`;
  useEffect(() => {
    const restore = () => {
      try {
        window.scrollTo({ top: Number(sessionStorage.getItem(pkey(scrollKey)) ?? 0) });
      } catch {
        // Storage blocked: start at the top, as a fresh view would.
      }
    };
    const save = () => {
      try {
        sessionStorage.setItem(pkey(scrollKey), String(window.scrollY));
      } catch {
        // Not remembering a scroll position is not worth surfacing.
      }
    };
    window.addEventListener("scroll", save, { passive: true });
    const frame = requestAnimationFrame(restore);
    return () => {
      cancelAnimationFrame(frame);
      save();
      window.removeEventListener("scroll", save);
    };
  }, [scrollKey]);


  const source: GridSource =
    collectionId != null
      ? { type: "collection", id: collectionId }
      : {
          type: "library",
          tag: tag ?? null,
          performer: performer ?? null,
          studio: studio ?? null,
          kind: kind ?? null,
          q: q ?? null,
          filters,
        };

  function clearFilters() {
    void navigate({ to: "/browse", search: {} });
  }

  /**
   * Writes a filter change back to the URL.
   *
   * Merged over the current search rather than replacing it, so the sort
   * survives a filter change; the cleared entries come through as explicit
   * `undefined`, which is what removes them from the href.
   */
  function applyFilters(next: Filters) {
    void navigate({
      to: "/browse",
      search: (current) => ({
        ...current,
        ...filtersToSearch(next),
        // A different set of results starts again at page 1.
        page: undefined,
      }),
    });
  }

  /**
   * Which layout context this page counts as (§1).
   *
   * BrowsePage renders several of the contexts the spec names — the library,
   * a collection, a performer's or studio's items — so the scope comes from
   * the search params rather than the route. Keeping collections on one
   * shared "collection" scope rather than one per id is deliberate: a
   * per-collection layout is a setting nobody asked for and hundreds of
   * stored entries nobody will ever clear.
   */
  const scope =
    collectionId != null
      ? "collection"
      : performer
        ? "performer"
        : studio
          ? "studio"
          : q
            ? "search"
            : "library";

  const activeFilter = tag
    ? `Tag: ${tag}`
    : studio
      ? `Studio: ${studio}`
      : performer
        ? `Performer: ${performer}`
        : kind
          ? kind.charAt(0).toUpperCase() + kind.slice(1) + "s"
          : q
            ? `Search: “${q}”`
            : null;

  // The page's name: what you searched for or narrowed to, or the library.
  const pageTitle =
    collectionId != null
        ? "Collection"
        : q
          ? `\u201c${q}\u201d`
          : performer
            ? performer
            : studio
              ? studio
              : tag
                ? tag
                : kind
                  ? kind.charAt(0).toUpperCase() + kind.slice(1) + "s"
                  : "Library";

  // Narrowed to one thing (a tag, studio, performer, kind or collection).
  const inside = activeFilter || collectionId != null;
  // The library itself, nothing narrowed: the banner instead of a heading.
  const atRoot = !inside && !q && !hasActiveFilters(filters);

  return (
    // Outside AppShell, not inside it: AppShell reports the scope up to the
    // layout's appearance menu, and the menu has to read the same scope the
    // grid below it writes to or the panel would be editing a page it isn't on.
    <PageScope name={scope}>
      <AppShell title={pageTitle} ownHeading>
        <div className="relative isolate">
        <PageRibbon />
        <PageBody className="space-y-10 pb-24 md:space-y-12 md:pt-[calc(60px+1rem)]">
        {atRoot && <h1 className="sr-only">Library</h1>}
        <MediaGrid
          source={source}
          toolbarStart={<LibrarySearch initial={q} />}
          aside={
            source.type === "library" ? (
              <>
                <WatchedSidebar
                  value={filters.watched}
                  onChange={(watched) => applyFilters({ ...filters, watched })}
                />
                <SidebarSeparator />
                <div className="pt-6" />
                <StudioSidebar
                  selected={studio ?? null}
                  onSelect={(next) =>
                    void navigate({
                      to: "/browse",
                      search: (current) => ({ ...current, studio: next ?? undefined, page: undefined }),
                    })
                  }
                />
                <SidebarSeparator />
                <TagSidebar
                  selected={tag ?? null}
                  onSelect={(next) =>
                    void navigate({
                      to: "/browse",
                      search: (current) => ({ ...current, tag: next ?? undefined, page: undefined }),
                    })
                  }
                />
              </>
            ) : undefined
          }
          header={({ total }) => (
            // The library itself has no header: it opens straight on the
            // sidebar and the grid. Its heading is the hidden one below.
            atRoot ? null : (
            <header className="space-y-5 pt-2 md:pt-6">
              <nav className="flex flex-wrap items-center gap-x-2 text-xs font-semibold uppercase tracking-[0.3em] text-primary">
                {inside ? (
                  <button
                    type="button"
                    onClick={() => void navigate({ to: "/browse", search: {} })}
                    className="uppercase tracking-[0.3em] transition-opacity hover:opacity-70"
                  >
                    Library
                  </button>
                ) : (
                  <span>Library</span>
                )}
              </nav>

              <h1 className="sensitive line-clamp-2 text-4xl font-black leading-[0.95] tracking-tighter md:text-6xl">
                {inside || q ? (
                  pageTitle
                ) : total !== undefined ? (
                  <>
                    <span className="tabular-nums text-primary">{total.toLocaleString()}</span>{" "}
                    {total === 1 ? "video" : "videos"}
                  </>
                ) : (
                  "Library"
                )}
              </h1>

              <div className="flex flex-wrap items-center gap-x-5 gap-y-3 text-sm text-muted-foreground">
                {(inside || q) && total !== undefined && (
                  <span className="tabular-nums">
                    {total.toLocaleString()} {total === 1 ? "item" : "items"}
                  </span>
                )}
                {(activeFilter || collectionId != null) && (
                  <button
                    type="button"
                    onClick={clearFilters}
                    className="flex items-center gap-1.5 transition-colors hover:text-foreground"
                  >
                    {activeFilter ?? "Collection"}
                    <X className="size-3.5" />
                  </button>
                )}
                {(hasActiveFilters(filters) || q) && (
                  <SaveSearchButton
                    filters={filters}
                    query={q}
                    search={window.location.search.replace(/^\?/, "")}
                  />
                )}
              </div>

              {/* The filters in force, each removable. Renders nothing when
                  nothing is filtered. */}
              {source.type === "library" && (
                <div className="empty:hidden">
                  <FilterChips
                    filters={filters}
                    onChange={applyFilters}
                    onClear={clearFilters}
                  />
                </div>
              )}
            </header>
            )
          )}
          // The URL wins when it names a sort — a shared or bookmarked link
          // has to open the order it describes. The remembered preference is
          // only the starting point when it does not.
          pageSize={20}
          sort={
            (sort ?? "released") as Parameters<
              typeof MediaGrid
            >[0]["sort"]
          }
          year={year != null ? String(year) : ""}
          month={month}
          onViewStateChange={(state) => {
            writeSortPreference("library", state.sort);
            void navigate({
              to: "/browse",
              search: (current) => ({
                ...current,
                sort: state.sort,
                year: state.year ? Number(state.year) : undefined,
                // Written even when undefined, which is what clears a month
                // that is already in the URL — picking a whole year after a
                // month would otherwise keep the old month and show one month
                // of the new year instead of all of it.
                month: state.month,
                page: undefined,
              }),
            });
          }}
          onFiltersChange={applyFilters}
          // The page lives in the URL, so going back from a video lands on
          // the page you left and a page can be bookmarked or shared.
          page={search.page ?? 1}
          onPageChange={(next) =>
            void navigate({
              to: "/browse",
              search: (current) => ({ ...current, page: next > 1 ? next : undefined }),
            })
          }
        />
        </PageBody>
        </div>
      </AppShell>
    </PageScope>
  );
}
