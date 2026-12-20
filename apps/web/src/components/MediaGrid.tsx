// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useWindowVirtualizer } from "@tanstack/react-virtual";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { MediaCard, type MediaCardItem } from "./MediaCard";
import { tileWidthPx, useAppearance } from "@/lib/appearance";
import { useIsMobile } from "@/lib/useMediaQuery";
import { cardLayout, MOBILE_MAX_TILE_PX } from "@/lib/layout";
import { useQueue, type QueueItem } from "@/lib/queue";
import {
  ChevronDown,
  Loader2,
  LayoutGrid,
  List,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  GripVertical,
  Heart,
  ListPlus,
  ListStart,
  ListVideo,
  Pencil,
  Play,
  ScanEye,
} from "lucide-react";
import { ContextMenu, type ContextMenuState } from "./ContextMenu";
import { FilterMenu } from "./FilterBar";
import { recordRecent } from "@/lib/recent";
import { setMediaDragData } from "@/lib/dragMedia";
import { reorderCollectionItems } from "@/lib/mediaItemApi";
import { isTypingTarget, openDetails, playItem } from "@/lib/appEvents";
import { useCardShortcuts } from "@/lib/cardShortcuts";
import { useIsOwner } from "@/lib/profile";
import { tileShapeEntries, useTileShape } from "@/lib/tileMenu";
import {
  chunkIntoRows,
  columnsForWidth,
  columnWidthFor,
} from "@/lib/gridLayout";
import {
  EMPTY_FILTERS,
  SORT_OPTIONS,
  filterParams,
  type Filters,
  type SortValue,
} from "@/lib/filters";
import { cn } from "@/lib/utils";
import { pkey } from "@/lib/profileStorage";
import { MediaListItem } from "./MediaListItem";
import { qk } from "@/lib/queryKeys";

export type GridSource =
  | {
      type: "library";
      tag: string | null;
      performer: string | null;
      studio: string | null;
      kind: string | null;
      q: string | null;
      /** The composable filters (§7). Absent on a collection, which is a
          fixed list rather than a query. */
      filters?: Filters;
    }
  | { type: "collection"; id: number };

type MediaItemsResponse = {
  items: MediaCardItem[];
  page: number;
  pageSize: number;
  hasMore?: boolean;
  /** How many rows match in total. Sent on the first page only. */
  total?: number;
};

async function fetchMediaItems(
  source: GridSource,
  sort: SortValue,
  year: string,
  page: number,
  randomSeed: number,
  month?: number,
  pageSize?: number,
): Promise<MediaItemsResponse> {
  if (source.type === "collection") {
    const res = await fetch(`/api/collections/${source.id}/items?page=${page}`);
    if (!res.ok) throw new Error(`Failed to load collection: ${res.status}`);
    return res.json();
  }

  // Seeded from the filters so the composable set and the single-value entry
  // points end up in one query string, with the filters written first and
  // the explicit props able to override them.
  const params = filterParams(source.filters ?? EMPTY_FILTERS);
  if (source.tag) params.set("tag", source.tag);
  if (source.performer) params.set("performer", source.performer);
  if (source.studio) params.set("studio", source.studio);
  if (source.kind) params.set("kind", source.kind);
  if (source.q) params.set("q", source.q);
  params.set("sort", sort);
  if (year) params.set("year", year);
  if (month !== undefined) params.set("month", String(month));
  // One seed for the life of the grid, so a shuffled view keeps a single
  // order across its pages instead of reshuffling under the scroll.
  if (sort === "random") params.set("seed", String(randomSeed));
  params.set("page", String(page));
  if (pageSize !== undefined) params.set("pageSize", String(pageSize));

  const res = await fetch(`/api/media-items?${params}`);
  if (!res.ok) throw new Error(`Failed to load media items: ${res.status}`);
  return res.json();
}

/**
 * Last measured column count, per tile width.
 *
 * Module scope on purpose: it has to outlive the component, because the whole
 * point is to be right on the *next* mount. Not persisted — a reload has no
 * scroll position to restore either, so a fresh guess costs nothing.
 */
/**
 * The grid's minimum tile width, as a percent of the widest tile: 312px, so a
 * laptop-width window (about 1,700px, the filter panel beside the grid) fits
 * four columns. Fixed rather than read from the stored tile size: that slider
 * is gone from Appearance, so a value saved by an older build would otherwise
 * give one install three columns and another four at the same width.
 */
const GRID_TILE_PERCENT = 60;

const columnsByTileWidth = new Map<number, number>();

function rememberColumns(tileWidth: number, columns: number): void {
  columnsByTileWidth.set(tileWidth, columns);
}

function rememberedColumns(tileWidth: number): number {
  return columnsByTileWidth.get(tileWidth) ?? 1;
}

export function MediaGrid({
  source,
  sort: initialSort = "newest",
  year: initialYear = "",
  month: initialMonth,
  onFiltersChange,
  onViewStateChange,
  header,
  toolbarStart,
  aside,
  pageSize,
  page: controlledPage,
  onPageChange,
}: {
  source: GridSource;
  sort?: SortValue;
  year?: string;
  /** 1-12, set by the timeline. Only meaningful alongside a year. */
  month?: number;
  /**
   * Lets the toolbar offer the filter menu. Omitted by the surfaces that do
   * not own a filter set — a performer's videos, a studio's — where the
   * button would open a panel whose choices had nowhere to be written.
   */
  onFiltersChange?: (next: Filters) => void;
  onViewStateChange?: (state: {
    sort: SortValue;
    year: string;
    month?: number;
  }) => void;
  /**
   * Rendered above the toolbar in every state (loading, empty, loaded), with
   * the first page the grid already fetched. Lets a page build its opening
   * shot from what the grid shows without a second request.
   */
  /** Sits at the start of the toolbar row, opposite the sort controls. */
  toolbarStart?: React.ReactNode;
  /**
   * A side panel beside the toolbar and grid on wide screens, held in view
   * while the grid scrolls. Hidden below lg, where there is no room for it.
   */
  aside?: React.ReactNode;
  /**
   * Numbered pages of this many items instead of loading more on scroll.
   * Library grids only; a collection always scrolls.
   */
  pageSize?: number;
  /**
   * The page, when the caller keeps it (in the URL, say) with onPageChange;
   * the caller then also owns going back to page 1 when the view changes.
   */
  page?: number;
  onPageChange?: (page: number) => void;
  header?: (state: {
    items: MediaCardItem[];
    total: number | undefined;
    loading: boolean;
  }) => React.ReactNode;
}) {
  const { tileInfo, viewMode, tileShape, density } = useAppearance();
  const isMobile = useIsMobile();
  const setTileShape = useTileShape();
  const isOwner = useIsOwner();
  const { add, addNext, clear } = useQueue();
  // Every length the grid needs comes from here, so the mode and density can
  // change the shape of the page without this component knowing what either
  // of them means.
  const layout = cardLayout(
    tileWidthPx(GRID_TILE_PERCENT),
    viewMode,
    density,
    tileInfo,
    tileShape,
  );
  const tileWidth = isMobile
    ? Math.min(layout.widthPx, MOBILE_MAX_TILE_PX)
    : layout.widthPx;
  const [menu, setMenu] = useState<ContextMenuState | null>(null);
  // Which card the keyboard is pointing at, hover or focus. Owned by the
  // shortcut layer so a row and a grid agree about it.
  const { engaged, peek, toggleFavourite, toggleWatched } = useCardShortcuts();
  const [sort, setSort] = useState<SortValue>(initialSort);
  const [year, setYear] = useState(initialYear);
  const [month, setMonth] = useState(initialMonth);

  /**
   * Follow the period in the URL when it changes underneath us.
   *
   * Without this the grid keeps whatever it was mounted with. That was not
   * hypothetical: the timeline navigated, the page re-rendered without
   * remounting — AppShell keys its main region on the pathname, and only the
   * search string had changed — and the grid went on requesting the old
   * period. The month reached the server without its year, which the server
   * ignores, so picking a month filtered nothing at all.
   */
  useEffect(() => setYear(initialYear), [initialYear]);
  useEffect(() => setMonth(initialMonth), [initialMonth]);
  /**
   * The shuffle's seed.
   *
   * Held rather than re-rolled per request: every page of a random sort has
   * to be drawn from the *same* shuffle, or paging would show one item twice
   * and skip another. Re-rolled only when the user picks Random again, which
   * is what makes choosing it a second time mean "shuffle again" rather than
   * a no-op.
   */
  const [randomSeed, setRandomSeed] = useState(() =>
    Math.floor(Math.random() * 1_000_000),
  );

  const isCollection = source.type === "collection";
  const collectionId = isCollection ? source.id : undefined;
  const queryClient = useQueryClient();
  const reorderFrom = useRef<number | null>(null);
  const reorderIndicator = useRef<HTMLElement | null>(null);

  const paginated = pageSize !== undefined && source.type === "library";
  const [internalPage, setInternalPage] = useState(1);
  const pageControlled = controlledPage !== undefined && onPageChange !== undefined;
  const page = pageControlled ? controlledPage : internalPage;
  const setPage = pageControlled ? onPageChange : setInternalPage;
  // Any change to what is shown starts again at page 1: page 7 of one studio
  // means nothing for another, and may not exist. (A caller that keeps the
  // page does this itself, alongside the change.)
  const viewKey = JSON.stringify([source, sort, year, month, randomSeed]);
  const [pagedView, setPagedView] = useState(viewKey);
  if (pagedView !== viewKey) {
    setPagedView(viewKey);
    if (!pageControlled) setInternalPage(1);
  }

  const {
    data,
    error,
    isLoading,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isPlaceholderData,
  } = useInfiniteQuery({
    queryKey:
      source.type === "collection"
        ? qk.collectionItems.list(source.id)
        : qk.mediaItems.grid({
            tag: source.tag,
            performer: source.performer,
            studio: source.studio,
            kind: source.kind,
            q: source.q,
            sort,
            // Must be in the key: without it React Query serves one year's
            // results for another, which reads as the filter doing nothing.
            year,
            // Same reasoning, and the same failure: serialised rather than
            // spread so adding a filter later cannot silently fall out of
            // the key and start serving another filter's results.
            filters: filterParams(source.filters ?? EMPTY_FILTERS).toString(),
            month: month ?? null,
            seed: sort === "random" ? randomSeed : null,
            page: paginated ? page : null,
          }),
    queryFn: ({ pageParam }) =>
      fetchMediaItems(
        source,
        sort,
        year,
        paginated ? page : pageParam,
        randomSeed,
        month,
        paginated ? pageSize : undefined,
      ),
    initialPageParam: 1,
    // Paged, the current page stays up while the next loads, so the grid
    // does not drop to skeletons and jump on every page turn.
    placeholderData: paginated ? (previous) => previous : undefined,
    // The server returns one row past the page size to answer this, so
    // there's no COUNT(*) behind it. Older responses without `hasMore` fall
    // back to a full page meaning "probably more".
    getNextPageParam: (lastPage) => {
      if (paginated) return undefined;
      const more =
        lastPage.hasMore ?? lastPage.items.length === lastPage.pageSize;
      return more ? lastPage.page + 1 : undefined;
    },
  });

  // A page turn in flight: the previous page is still showing as placeholder.
  // Held for a moment at least, so the loader is seen even when the local
  // server answers in a few milliseconds and a page turn would otherwise
  // look like nothing happened until the grid jumped.
  const [turnHeld, setTurnHeld] = useState(false);
  useEffect(() => {
    if (!turnHeld) return;
    const timer = window.setTimeout(() => setTurnHeld(false), TURN_MIN_MS);
    return () => window.clearTimeout(timer);
  }, [turnHeld, page]);
  const turningPage = paginated && (isPlaceholderData || turnHeld);

  // The first page carries it; later pages leave it undefined rather than
  // recounting, so read it from where it is sent.
  const totalCount = data?.pages[0]?.total;
  const items = data?.pages.flatMap((p) => p.items) ?? [];

  // The space under each row is a row's own padding rather than a grid gap:
  // virtualized rows are absolutely positioned, so a grid row-gap would have
  // nothing to apply to.
  // Grid or list, remembered across visits. The list is two records a row on
  // a wide screen, one on a phone.
  const [listView, setListView] = useState(() => {
    try {
      return localStorage.getItem(pkey(VIEW_STORAGE_KEY)) === "list";
    } catch {
      return false;
    }
  });
  const chooseView = (list: boolean) => {
    setListView(list);
    try {
      localStorage.setItem(pkey(VIEW_STORAGE_KEY), list ? "list" : "grid");
    } catch {
      // Not remembering the choice is not worth surfacing.
    }
  };

  const COLUMN_GAP_PX = listView ? 28 : layout.columnGapPx;
  const ROW_SPACING_PX = listView ? 16 : layout.rowGapPx;

  const [gridNode, setGridNode] = useState<HTMLDivElement | null>(null);
  // Seeded from the last measurement at this tile width rather than from 1.
  //
  // The grid cannot know its own width until it has mounted, so the first
  // render has to guess. Guessing one column makes the virtualizer claim a
  // page many times its real height, and scroll restoration returning to that
  // render lands somewhere arbitrary. Coming back to a page you have already
  // seen, at a width you have already measured, the guess is simply right.
  const [gridColumns, setColumns] = useState(() => rememberedColumns(tileWidth));
  const [columnWidth, setColumnWidth] = useState(tileWidth);
  // How far the grid sits down the page. The window is the scroller, so the
  // virtualizer has to discount everything above the grid or every row lands
  // one header too high.
  const [scrollMargin, setScrollMargin] = useState(0);

  useLayoutEffect(() => {
    const node = gridNode;
    if (!node) return;

    // Mirrors repeat(auto-fill, minmax(tileWidth, 1fr)) — the CSS the grid
    // used before it was virtualized — so the tile size chosen in Appearance
    // still decides the column count.
    const measure = () => {
      const width = node.clientWidth;
      const next = columnsForWidth(width, tileWidth, COLUMN_GAP_PX);
      rememberColumns(tileWidth, next);
      setColumns(next);
      setColumnWidth(columnWidthFor(width, next, COLUMN_GAP_PX));
      setScrollMargin(node.offsetTop);
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    // Also watched because the grid's offsetTop moves when something above it
    // appears — the bulk action bar, most visibly — which never changes the
    // grid's own size and so would not trigger the observer above.
    observer.observe(document.body);
    return () => observer.disconnect();
    // gridNode is a dependency, not a ref read, precisely because the grid is
    // not mounted on the first pass — the skeleton is.
  }, [gridNode, tileWidth, COLUMN_GAP_PX]);

  const columns = listView ? (isMobile ? 1 : 2) : gridColumns;
  const rows = chunkIntoRows(items, columns);

  const virtualizer = useWindowVirtualizer({
    count: rows.length,
    // Only the starting guess: measureElement below replaces it with the real
    // height as each row renders, so mixed card heights settle on their own.
    // Taken from the layout rather than hardcoded here, so the card's shape
    // and this scrollbar cannot drift apart.
    estimateSize: () =>
      listView
        ? 120 + ROW_SPACING_PX
        : Math.round(columnWidth * layout.heightRatio) + 72 + ROW_SPACING_PX,
    overscan: 3,
    scrollMargin,
  });
  const virtualRows = virtualizer.getVirtualItems();

  // One roving tab stop: Tab moves into the grid and straight back out, and
  // the arrows move within it. Without this, tabbing through a virtualized
  // grid would walk to the end of the rendered window and then fall out of
  // the grid entirely, with no way to reach the rest of the library.
  const [tabStop, setTabStop] = useState(0);
  const pendingFocus = useRef(false);
  const safeTabStop = Math.min(tabStop, Math.max(0, items.length - 1));

  useEffect(() => {
    if (!pendingFocus.current) return;
    const node = gridNode?.querySelector<HTMLElement>(
      `[data-grid-index="${safeTabStop}"]`,
    );
    // Missing means the row has not been rendered yet; the scroll below will
    // bring it in and this runs again on the next commit.
    if (node) {
      node.focus();
      pendingFocus.current = false;
    }
  }, [gridNode, safeTabStop, virtualRows]);

  function moveFocus(to: number) {
    const next = Math.max(0, Math.min(items.length - 1, to));
    if (next === safeTabStop) return;
    setTabStop(next);
    pendingFocus.current = true;
    virtualizer.scrollToIndex(Math.floor(next / columns), { align: "auto" });
  }

  function handleGridKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    const moves: Record<string, number> = {
      ArrowRight: safeTabStop + 1,
      ArrowLeft: safeTabStop - 1,
      ArrowDown: safeTabStop + columns,
      ArrowUp: safeTabStop - columns,
      Home: 0,
      End: items.length - 1,
      // J/K walk the list linearly rather than by row, which is what they
      // mean everywhere else they appear — the arrows already do geometry.
      j: safeTabStop + 1,
      k: safeTabStop - 1,
    };
    const next = moves[event.key];
    if (next !== undefined) {
      event.preventDefault();
      moveFocus(next);
    }
    // Everything else is handled by the window listener below, which also
    // accepts a hovered card as its target.
  }

  /**
   * The grid-only shortcuts.
   *
   * The card actions — Space, P, F, W, E, Q — live in CardShortcutProvider,
   * because they act on a card and cards are rendered by rows and pickers
   * too. These two are different: R needs the list the grid is showing, and
   * C opens a menu whose entries are grid-specific (open folder, play from
   * here). Both read the engaged card from the shortcut layer so they aim at
   * the same place the rest do.
   */
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (isTypingTarget(event.target)) return;
      if (document.querySelector('[role="dialog"], [role="menu"]')) return;
      if (!engaged) return;

      const index = items.findIndex((entry) => entry.id === engaged.id);
      const item = items[index];
      if (!item) return;

      if (event.key === "c") {
        event.preventDefault();
        openContextMenuAtCard(item, index);
      } else if (event.key === "r") {
        event.preventDefault();
        const playable = items.filter((entry) => entry.itemType !== "folder");
        const pick = playable[Math.floor(Math.random() * playable.length)];
        if (pick) openDetails(pick.id);
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  /**
   * The keyboard's way into the context menu.
   *
   * A key press has no cursor to anchor to, so the menu is placed against the
   * focused card's own box — which is where a mouse user would have had to be
   * standing to open it anyway.
   */
  function openContextMenuAtCard(item: MediaCardItem, index: number) {
    const node = gridNode?.querySelector<HTMLElement>(
      `[data-grid-index="${index}"]`,
    );
    const rect = node?.getBoundingClientRect();
    openContextMenu(
      {
        preventDefault: () => {},
        clientX: rect ? rect.left + 16 : 0,
        clientY: rect ? rect.top + 16 : 0,
      } as React.MouseEvent,
      item,
    );
  }

  // Keeps the tab stop on whatever was last focused, so clicking one card and
  // then using the arrows continues from there rather than jumping to the top.
  function handleGridFocus(event: React.FocusEvent<HTMLDivElement>) {
    const card = (event.target as HTMLElement).closest?.("[data-grid-index]");
    const index = Number(card?.getAttribute("data-grid-index"));
    if (!Number.isNaN(index)) setTabStop(index);
  }

  // Neither call site owns a scroll container — the page itself scrolls — so
  // the observer's default viewport root is the right one and needs no ref
  // plumbing from the parent.
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || !hasNextPage) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && !isFetchingNextPage)
          void fetchNextPage();
      },
      // Start the next page slightly before the sentinel is actually on
      // screen, so scrolling doesn't visibly stall at the boundary.
      { rootMargin: "400px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  function handleCardClick(item: MediaCardItem) {
    recordRecent("browsed", item);
    openDetails(item.id);
  }

  function startDrag(event: React.DragEvent, item: MediaCardItem) {
    setMediaDragData(event.dataTransfer, { ids: [item.id], label: item.title });
  }

  function startReorderDrag(event: React.DragEvent, item: MediaCardItem) {
    reorderFrom.current = item.id;
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/x-reorder", String(item.id));
  }

  function handleReorderOver(event: React.DragEvent) {
    if (!isCollection || reorderFrom.current === null) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    const target = (event.currentTarget as HTMLElement);
    if (reorderIndicator.current && reorderIndicator.current !== target) {
      reorderIndicator.current.style.outline = "";
    }
    target.style.outline = "2px solid var(--color-primary, #3b82f6)";
    reorderIndicator.current = target;
  }

  function handleReorderLeave(event: React.DragEvent) {
    const target = event.currentTarget as HTMLElement;
    if (!event.relatedTarget || !target.contains(event.relatedTarget as Node)) {
      target.style.outline = "";
      if (reorderIndicator.current === target) reorderIndicator.current = null;
    }
  }

  function handleReorderDrop(event: React.DragEvent, targetItem: MediaCardItem) {
    event.preventDefault();
    if (reorderIndicator.current) {
      reorderIndicator.current.style.outline = "";
      reorderIndicator.current = null;
    }
    const fromId = reorderFrom.current;
    reorderFrom.current = null;
    if (!fromId || fromId === targetItem.id || !collectionId) return;

    const fromIndex = items.findIndex((i) => i.id === fromId);
    const toIndex = items.findIndex((i) => i.id === targetItem.id);
    if (fromIndex === -1 || toIndex === -1) return;

    const newItems = [...items];
    const [moved] = newItems.splice(fromIndex, 1);
    newItems.splice(toIndex, 0, moved);
    const orderedIds = newItems.map((i) => i.id);

    queryClient.setQueryData(
      qk.collectionItems.list(collectionId),
      (old: { pages: { items: MediaCardItem[]; page: number; pageSize: number; hasMore: boolean }[]; pageParams: number[] } | undefined) => {
        if (!old) return old;
        return { ...old, pages: [{ ...old.pages[0], items: newItems }] };
      },
    );

    void reorderCollectionItems(collectionId, orderedIds);
  }

  function handleReorderEnd() {
    reorderFrom.current = null;
    if (reorderIndicator.current) {
      reorderIndicator.current.style.outline = "";
      reorderIndicator.current = null;
    }
  }

  function queueItemFor(item: MediaCardItem): QueueItem {
    return {
      id: item.id,
      title: item.title,
      thumbnailFile: item.thumbnailFile,
      durationSeconds: item.durationSeconds,
    };
  }

  /**
   * The right-click menu for one card (§13).
   *
   * Built per item rather than once, because which entries make sense depends
   * on what the card is: a folder has nothing to play or queue, and a photo
   * has no watch state to toggle. Offering them greyed out would be a longer
   * menu that says less.
   *
   * Nothing here deletes or moves an original — the menu tops out at metadata
   * and navigation, per §29.
   */
  function openContextMenu(event: React.MouseEvent, item: MediaCardItem) {
    event.preventDefault();

    const isVideo = item.itemType === "video";

    setMenu({
      x: event.clientX,
      y: event.clientY,
      entries: [
        ...(isVideo
          ? [
              {
                label: "Play",
                icon: Play,
                onSelect: () => {
                  recordRecent("played", item);
                  playItem(item.id);
                },
              },
              ...(item.lastPositionSeconds
                ? [
                    {
                      label: "Resume",
                      icon: Play,
                      onSelect: () => {
                        recordRecent("played", item);
                        playItem(item.id, { resume: true });
                      },
                    },
                  ]
                : []),
            ]
          : []),
        {
          label: "Peek",
          icon: ScanEye,
          onSelect: () => peek(item),
        },
        ...(isVideo
          ? [
              { separator: true as const },
              {
                label: "Add to queue",
                icon: ListPlus,
                onSelect: () => add(queueItemFor(item)),
              },
              {
                label: "Play next",
                icon: ListVideo,
                onSelect: () => addNext(queueItemFor(item)),
              },
              {
                label: "Play from here",
                icon: ListStart,
                onSelect: () => void playFromHere(item.id),
              },
            ]
          : []),
        // Shared with every other surface that draws tiles, so the same tile
        // offers the same shape entries wherever it is right-clicked. Library
        // management, so the owner profile's only.
        ...(isOwner
          ? [{ separator: true as const }, ...tileShapeEntries(item, tileShape, setTileShape)]
          : []),
        { separator: true as const },
        {
          label: "Favourite",
          icon: Heart,
          onSelect: () => toggleFavourite(item),
        },
        ...(isVideo
          ? [
              {
                label: "Toggle watched",
                icon: item.lastPositionSeconds ? Eye : EyeOff,
                onSelect: () => toggleWatched(item),
              },
            ]
          : []),
        ...(isOwner
          ? [
              {
                label: "Edit details",
                icon: Pencil,
                onSelect: () => openDetails(item.id),
              },
            ]
          : []),
      ],
    });
  }

  async function fetchAllQueueItems(): Promise<QueueItem[]> {
    const all: QueueItem[] = [];
    let page = 1;
    while (true) {
      const response = await fetchMediaItems(
        source,
        sort,
        year,
        page,
        randomSeed,
        month,
      );
      all.push(
        ...response.items
          .filter((item) => item.itemType === "video")
          .map((item) => ({
            id: item.id,
            title: item.title,
            thumbnailFile: item.thumbnailFile,
            durationSeconds: item.durationSeconds,
          })),
      );
      const hasMore =
        response.hasMore ?? response.items.length === response.pageSize;
      if (!hasMore) return all;
      page += 1;
    }
  }

  /**
   * Play All, but starting at the item you clicked (§10).
   *
   * The distinction from Play All matters on a sorted view: an album or a
   * series in order is exactly the case where you want the rest of the list
   * to follow on from where you are, rather than restarting it from the top
   * or queueing only the one item.
   *
   * It queues every *later* item and none of the earlier ones, which is what
   * "from here" means — wrapping around to the beginning would be Play All
   * with a different starting point, a different feature.
   */
  async function playFromHere(startId: number) {
    const queueItems = await fetchAllQueueItems();
    const start = queueItems.findIndex((entry) => entry.id === startId);
    // Not in the playable list at all — a photo, or a folder. Opening it is
    // still the right response to the click.
    if (start === -1) {
      openDetails(startId);
      return;
    }
    clear();
    queueItems.slice(start + 1).forEach(add);
    openDetails(startId);
  }

  // State, not a ref: the panel is rebuilt when the grid swaps its loading
  // state for its results, and the hook has to follow it to the new node.
  const [panelNode, setPanelNode] = useState<HTMLDivElement | null>(null);
  useStickyPanel(panelNode);

  const pageCount =
    paginated && totalCount !== undefined ? Math.max(1, Math.ceil(totalCount / pageSize)) : 1;
  function turnTo(next: number) {
    if (next < 1 || next > pageCount || next === page) return;
    setPage(next);
    setTurnHeld(true);
    // Back to the top of the grid, under the masthead, not the page.
    if (gridNode) {
      const top = gridNode.getBoundingClientRect().top + window.scrollY - 120;
      window.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
    }
  }
  // The keyboard turns pages too: [ and ] anywhere you are not typing, and
  // the left and right arrows when nothing has focus (inside the grid the
  // arrows move between tiles, so they are left to it there).
  const turnToRef = useRef(turnTo);
  turnToRef.current = turnTo;
  useEffect(() => {
    if (!paginated) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      // Not while something is open over the grid: the player uses [ and ]
      // for its own jumps, and a dialog's keys are the dialog's.
      if (document.querySelector('[aria-modal="true"], [role="dialog"], dialog[open]')) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))
      )
        return;
      const idle = !document.activeElement || document.activeElement === document.body;
      const step =
        event.key === "]" || (idle && event.key === "ArrowRight")
          ? 1
          : event.key === "[" || (idle && event.key === "ArrowLeft")
            ? -1
            : 0;
      if (!step) return;
      event.preventDefault();
      turnToRef.current(page + step);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [paginated, page]);

  const headerNode = header?.({
    items: data?.pages[0]?.items ?? [],
    total: totalCount,
    loading: isLoading,
  });

  // Filters, period and sort. In the toolbar on their own, or at the top of
  // the side panel when there is one (the toolbar then only shows below lg,
  // where the panel is hidden).
  // The grid-or-list switch on its own, as a Layout section of the side
  // panel: two labelled choices, in the panel's section style.
  const layoutSection = (
    <section aria-label="Layout" className="space-y-3">
      <p className="text-xs font-semibold uppercase tracking-[0.3em] text-primary">Layout</p>
      <div className="grid grid-cols-2 gap-2">
        {([false, true] as const).map((list) => {
          const Icon = list ? List : LayoutGrid;
          const active = listView === list;
          return (
            <button
              key={String(list)}
              type="button"
              onClick={() => chooseView(list)}
              aria-pressed={active}
              className={cn(
                "flex items-center justify-center gap-2 rounded-lg py-2 text-sm font-semibold transition-colors",
                active
                  ? "bg-primary/10 text-primary ring-1 ring-primary/50"
                  : "bg-foreground/[0.05] text-muted-foreground hover:bg-foreground/[0.09] hover:text-foreground",
              )}
            >
              <Icon className="size-4" />
              {list ? "List" : "Grid"}
            </button>
          );
        })}
      </div>
    </section>
  );

  const controls = (
    className?: string,
    panelAlign?: "left" | "right",
    withViewToggle = true,
  ) =>
    source.type === "library" ? (
      <div className={cn("flex flex-wrap items-center gap-x-6 gap-y-3", className)}>
        {onFiltersChange && (
          <FilterMenu
            filters={source.filters ?? EMPTY_FILTERS}
            onChange={onFiltersChange}
            align={panelAlign}
          />
        )}

        {withViewToggle && <div role="group" aria-label="View" className="flex items-center rounded-full bg-foreground/[0.06] p-1 ring-1 ring-foreground/10">
          {([false, true] as const).map((list) => {
            const Icon = list ? List : LayoutGrid;
            const active = listView === list;
            return (
              <button
                key={String(list)}
                type="button"
                onClick={() => chooseView(list)}
                aria-pressed={active}
                aria-label={list ? "List view" : "Grid view"}
                title={list ? "List view" : "Grid view"}
                className={cn(
                  "flex size-7 items-center justify-center rounded-full transition-colors",
                  active
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Icon className="size-3.5" />
              </button>
            );
          })}
        </div>}

        <label className="flex items-center gap-1 text-muted-foreground">
          <span className="sr-only">Sort</span>
          <select
            value={sort}
            onChange={(e) => {
              const next = e.target.value as SortValue;
              // Picking Random again reshuffles. Without this it is the
              // one option in the list that does nothing when chosen a
              // second time.
              if (next === "random")
                setRandomSeed(Math.floor(Math.random() * 1_000_000));
              setSort(next);
              onViewStateChange?.({ sort: next, year, month });
            }}
            className="cursor-pointer appearance-none bg-transparent pr-1 text-sm [field-sizing:content] text-foreground outline-none transition-colors hover:text-primary focus-visible:text-primary"
          >
            {SORT_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <ChevronDown aria-hidden className="pointer-events-none size-3.5" />
        </label>
      </div>
    ) : null;

  // Puts the aside, when there is one, beside the header and the grid on wide
  // screens, as a two-column CSS grid: the panel in a narrow first column,
  // fixed in place from the top of the page; the header and grid in the
  // second.
  // The wrappers are not positioned, so the grid's offsetTop (the
  // virtualiser's scroll margin) is still measured against the same parent.
  const framed = (content: React.ReactNode) =>
    aside ? (
      <div
        className="space-y-10 md:space-y-12 lg:grid lg:grid-cols-[15rem_minmax(0,1fr)] lg:gap-x-10 lg:gap-y-12 lg:space-y-0 xl:gap-x-12"
      >
        {/* The column only holds the space; the panel inside is fixed to the
            window, so it stays put however far the page scrolls. (Sticky
            let go of it as soon as the grid beside it ran out, which with a
            page of 20 is barely a screen.) Its left edge is wherever the
            column puts it. It behaves as sticky: at rest it starts under the
            masthead at its tallest, rides up with the page as you scroll,
            and stops under the slim bar (see useStickyPanel). Its foot
            stops just short of the window's. Only its list scrolls: a scrolling panel would clip
            the filter menu, which opens out past its edge. */}
        <aside className="col-start-1 row-span-2 row-start-1 hidden lg:block">
          <div
            ref={setPanelNode}
            className="fixed bottom-6 top-[calc(60px+var(--masthead-room)+1rem)] z-20 flex w-60 flex-col"
          >
            <div className="relative z-10 shrink-0 space-y-4 pb-6 text-sm">
              {toolbarStart}
              {controls(undefined, "left", false)}
            </div>
            <div aria-hidden className="mb-6 h-px shrink-0 bg-gradient-to-r from-foreground/15 via-foreground/10 to-transparent" />
            <div className="shrink-0 pb-6">{layoutSection}</div>
            <div aria-hidden className="mb-6 h-px shrink-0 bg-gradient-to-r from-foreground/15 via-foreground/10 to-transparent" />
            <div className="scrollbar-hide min-h-0 flex-1 overflow-y-auto">{aside}</div>
          </div>
        </aside>
        {headerNode && (
          <div className="min-w-0 lg:col-start-2 lg:row-start-1">
            {headerNode}
          </div>
        )}
        <div
          className={cn(
            "min-w-0 space-y-10 md:space-y-12 lg:col-start-2",
            headerNode ? "lg:row-start-2" : "lg:row-span-2 lg:row-start-1",
          )}
        >
          {content}
        </div>
      </div>
    ) : (
      <>
        {headerNode}
        {content}
      </>
    );

  if (isLoading) {
    return (
      <>
      {framed(<>
      {/* No `stagger` here: it sets the same `animation` property the
          skeletons need for their shimmer, and the two would fight. */}
      <div
        className="grid"
        style={{
          gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${tileWidth}px), 1fr))`,
          columnGap: COLUMN_GAP_PX,
          rowGap: ROW_SPACING_PX,
        }}
      >
        {Array.from({ length: 12 }).map((_, i) => (
          <div
            key={i}
            className="skeleton rounded-md"
            style={{ aspectRatio: layout.aspectRatio }}
          />
        ))}
      </div>
      </>)}
      </>
    );
  }

  if (error) {
    return (
      <>
        {framed(<p className="text-destructive">Could not load this view.</p>)}
      </>
    );
  }

  if (items.length === 0) {
    return (
      <>
        {framed(
          <>
            <div className={cn(aside && "lg:hidden")}>{toolbarStart}</div>
            <p className="text-muted-foreground">
              {source.type === "collection"
                ? "This collection is empty."
                : "Nothing here yet."}
            </p>
          </>,
        )}
      </>
    );
  }

  return (
    <>
      {framed(<>
      {/* One quiet row, in the same voice as the rest of the site: words,
          not boxes. Wraps as one run on a phone. */}
      <div className={cn("flex flex-wrap items-center gap-x-6 gap-y-3 text-sm", aside && "lg:hidden")}>
        {toolbarStart}
        {/* Counted by the server on the first page, so it is the size of the
            whole filtered set. A page with its own heading shows it there. */}
        {totalCount !== undefined && !header && (
          <span className="tabular-nums text-muted-foreground">
            {totalCount.toLocaleString()} {totalCount === 1 ? "item" : "items"}
          </span>
        )}

        {/* A collection has its own order; offering to re-sort it would
            imply the choice sticks, which it wouldn't. */}
        {controls("md:ml-auto")}
      </div>

      {/* Only the rows near the viewport exist in the DOM. A library of
          thousands used to build up that many card nodes as you scrolled and
          never gave any of them back.

          No `stagger` here, unlike the skeletons: rows mount as they are
          scrolled to, so an entry animation would re-run down the whole grid
          instead of playing once. */}
      <div
        ref={setGridNode}
        onKeyDown={handleGridKeyDown}
        onFocusCapture={handleGridFocus}
        aria-busy={turningPage || undefined}
        className="relative w-full"
        style={{ height: virtualizer.getTotalSize() }}
      >
        {/* Turning a page: the old page stays, dimmed, under a small loader
            until the new one arrives. The loader is held in the middle of
            the screen while the grid is under it (sticky inside a layer the
            grid's full height), so it is centred on what you can see, not
            on a grid that may run far below the fold. */}
        {turningPage && (
          <div className="pointer-events-none absolute inset-0 z-30">
            <div className="sticky top-[50vh] flex h-0 justify-center">
              <span className="flex -translate-y-1/2 items-center gap-2.5 rounded-full bg-card/90 px-4 py-2 text-sm font-semibold text-foreground shadow-2xl ring-1 ring-foreground/10 backdrop-blur-xl">
              <Loader2 className="size-4 animate-spin text-primary" />
              Loading
              </span>
            </div>
          </div>
        )}
        {virtualRows.map((virtualRow) => {
          const row = rows[virtualRow.index];
          if (!row) return null;
          return (
            <div
              key={virtualRow.key}
              data-index={virtualRow.index}
              ref={virtualizer.measureElement}
              // Raised while pointed at, so a list card's tooltip opens over
              // the row below rather than under it.
              className={cn(
                "absolute left-0 top-0 grid w-full transition-opacity duration-200 hover:z-20 focus-within:z-20",
                turningPage && "opacity-35",
              )}
              style={{
                gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
                columnGap: COLUMN_GAP_PX,
                paddingBottom: ROW_SPACING_PX,
                transform: `translateY(${
                  virtualRow.start - virtualizer.options.scrollMargin
                }px)`,
              }}
            >
              {row.map((item, column) => {
                const index = virtualRow.index * columns + column;
                const card = listView ? (
                  <MediaListItem
                    item={item}
                    gridIndex={index}
                    tabIndex={index === safeTabStop ? 0 : -1}
                    onClick={() => handleCardClick(item)}
                    onContextMenu={(event) => openContextMenu(event, item)}
                    onDragStart={isCollection
                      ? (event) => startReorderDrag(event, item)
                      : (event) => startDrag(event, item)}
                  />
                ) : (
                  <MediaCard
                    item={item}
                    gridIndex={index}
                    tabIndex={index === safeTabStop ? 0 : -1}
                    onClick={() => handleCardClick(item)}
                    onContextMenu={(event) =>
                      openContextMenu(event, item)
                    }
                    onDragStart={isCollection
                      ? (event) => startReorderDrag(event, item)
                      : (event) => startDrag(event, item)}
                  />
                );
                if (isCollection) {
                  return (
                    <div
                      key={item.id}
                      className="relative rounded-md transition-shadow"
                      onDragOver={handleReorderOver}
                      onDragLeave={handleReorderLeave}
                      onDrop={(e) => handleReorderDrop(e, item)}
                      onDragEnd={handleReorderEnd}
                    >
                      <div className="absolute -left-1 top-1 z-10 flex cursor-grab items-center rounded bg-black/50 p-0.5 text-white opacity-0 backdrop-blur-sm transition-opacity hover:opacity-100 group-hover:opacity-100 [div:hover>&]:opacity-100">
                        <GripVertical className="size-3.5" />
                      </div>
                      {card}
                    </div>
                  );
                }
                return <React.Fragment key={item.id}>{card}</React.Fragment>;
              })}
            </div>
          );
        })}
      </div>

      <div ref={sentinelRef} aria-hidden className="h-px" />

      {paginated && totalCount !== undefined && (
        <Pager
          page={page}
          pages={pageCount}
          onPage={turnTo}
        />
      )}

      {isFetchingNextPage && (
        <div
          className="grid"
          style={{
            gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${tileWidth}px), 1fr))`,
            columnGap: COLUMN_GAP_PX,
            rowGap: ROW_SPACING_PX,
          }}
        >
          {Array.from({ length: 4 }).map((_, i) => (
            <div
              key={i}
              className="skeleton rounded-md"
              style={{ aspectRatio: layout.aspectRatio }}
            />
          ))}
        </div>
      )}
      </>)}

      <ContextMenu state={menu} onClose={() => setMenu(null)} />

    </>
  );
}

/**
 * Sticky, for a fixed panel: its top starts where the stylesheet puts it and
 * moves up one pixel per pixel scrolled, until it reaches the slim
 * masthead's foot, then holds. Real `position: sticky` lets go when the
 * grid beside the panel runs out, which a page of 20 does within a screen;
 * a fixed panel never does. Written straight to the style inside one
 * animation frame per scroll, so scrolling never re-renders React.
 */
function useStickyPanel(node: HTMLDivElement | null) {
  useEffect(() => {
    if (!node) return;
    node.style.top = "";
    const restingTop = parseFloat(getComputedStyle(node).top) || 0;
    const stickAt = 60 + 24; // the slim masthead, plus breathing room
    let frame = 0;
    const update = () => {
      frame = 0;
      node.style.top = `${Math.max(stickAt, restingTop - window.scrollY)}px`;
      // The footer is pinned to the bottom of the window, so the panel's foot
      // stops just above it, at the same place however far you scroll.
      const footer = document.querySelector<HTMLElement>("[data-app-footer]");
      const footerTop = footer ? footer.getBoundingClientRect().top : Infinity;
      node.style.bottom = `${Math.max(24, window.innerHeight - footerTop + 24)}px`;
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (frame) cancelAnimationFrame(frame);
      node.style.top = "";
      node.style.bottom = "";
    };
  }, [node]);
}

/** The shortest time the page-turn loader shows, in ms. */
const TURN_MIN_MS = 450;

/** Where the grid-or-list choice is kept (per profile, via pkey). */
const VIEW_STORAGE_KEY = "grid-view";

/** Page numbers to show: the ends, and two either side of the current one. */
function pageList(page: number, pages: number): (number | "gap")[] {
  const wanted = new Set([1, pages, page - 2, page - 1, page, page + 1, page + 2]);
  const list: (number | "gap")[] = [];
  let last = 0;
  for (let n = 1; n <= pages; n += 1) {
    if (!wanted.has(n)) continue;
    if (n - last > 1) list.push("gap");
    list.push(n);
    last = n;
  }
  return list;
}

function Pager({
  page,
  pages,
  onPage,
}: {
  page: number;
  pages: number;
  onPage: (page: number) => void;
}) {
  if (pages <= 1) return null;
  const step =
    "flex h-10 items-center gap-1.5 rounded-full px-4 text-sm font-semibold transition-colors disabled:pointer-events-none disabled:opacity-30";
  return (
    <nav aria-label="Pages" className="flex flex-wrap items-center justify-center gap-1.5 pt-4">
      <button
        type="button"
        onClick={() => onPage(page - 1)}
        disabled={page === 1}
        className={cn(step, "text-muted-foreground hover:bg-foreground/[0.07] hover:text-foreground")}
      >
        <ChevronLeft className="size-4" />
        Prev
      </button>
      {pageList(page, pages).map((entry, index) =>
        entry === "gap" ? (
          <span key={`gap-${index}`} aria-hidden className="px-1 text-muted-foreground">
            …
          </span>
        ) : (
          <button
            key={entry}
            type="button"
            onClick={() => onPage(entry)}
            aria-current={entry === page ? "page" : undefined}
            className={cn(
              "size-10 rounded-full text-sm font-semibold tabular-nums transition-colors",
              entry === page
                ? "bg-primary text-primary-foreground shadow-[0_6px_24px_-8px_var(--primary)]"
                : "text-muted-foreground hover:bg-foreground/[0.07] hover:text-foreground",
            )}
          >
            {entry}
          </button>
        ),
      )}
      <button
        type="button"
        onClick={() => onPage(page + 1)}
        disabled={page === pages}
        className={cn(step, "text-muted-foreground hover:bg-foreground/[0.07] hover:text-foreground")}
      >
        Next
        <ChevronRight className="size-4" />
      </button>
    </nav>
  );
}
