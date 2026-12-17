// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useMemo, useRef, useState } from "react";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import {
  ArrowDownWideNarrow,
  EyeOff,
  FolderInput,
  LayoutGrid,
  Rows3,
  Loader2,
  Pin,
  Play,
  Shuffle,
  StepForward,
  ArrowRight,
  Check,
  ChevronRight,
  Copy,
  CornerLeftUp,
  FolderOpen,
  HardDrive,
  Search,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { OwnerOnlyPage } from "@/components/OwnerOnly";
import { PageBody } from "@/components/PageBody";
import { HeaderStart } from "@/components/shellContext";
import { FolderWall } from "@/components/folders/FolderWall";
import { useFolderPlayback, type FolderPlayMode } from "@/lib/folderPlayback";
import { togglePinnedFolder, usePinnedFolders, type FolderRef } from "@/lib/folderPrefs";
import { useIsOwner } from "@/lib/profile";
import { thumbnailUrl } from "@/lib/mediaItemApi";
import { formatBytes } from "@/lib/statsApi";
import { cn, formatDuration } from "@/lib/utils";
import { useToast } from "@/lib/toast";
import {
  crumbs,
  extension,
  findFolder,
  parentPath,
  searchFolders,
  sortFiles,
  FILE_SORTS,
  type FileSort,
  useDiskFiles,
  useDiskTree,
  type DiskFile,
  type DiskFolder,
  type DiskPhotos,
  type DiskRoot,
} from "@/lib/diskApi";
import { accent, countLabel, FOLDER_SORTS, metricOf, tilesFor, type FolderSort, type Metric } from "@/lib/folderLayout";

const route = getRouteApi("/folders");

/**
 * The library as it's laid out on the hard drive: the open folder's folders
 * as a wall of equal tiles, each wearing its cover with its share as a bar,
 * and under it the videos and photos sitting in the folder.
 *
 * Read from the paths the scanner stored, so it shows what the library
 * knows, not a live listing — a file added since the last scan appears after
 * the next one.
 */
export function FoldersPage() {
  return useIsOwner() ? <FoldersContent /> : <OwnerOnlyPage title="Folders" />;
}

function FoldersContent() {
  const search = route.useSearch();
  const navigate = useNavigate();
  const tree = useDiskTree();
  const roots = useMemo(() => tree.data?.roots ?? [], [tree.data]);
  const filesRef = useRef<HTMLElement>(null);

  const root = roots.find((r) => r.id === search.root) ?? roots[0] ?? null;
  const path = root && search.root === root.id ? (search.path ?? "") : "";
  const folder = root ? findFolder(root, path) : null;
  // Photos to measure by only when there are photos.
  const hue = hueFor(path);
  // The tiles and the space strip always measure by size.
  const metric: Metric = "bytes";
  const [sort, setSortState] = useState<FolderSort>(readSort);
  const setSort = (next: FolderSort) => {
    setSortState(next);
    try {
      localStorage.setItem(SORT_STORAGE, next);
    } catch {
      // A private window: the sort just isn't remembered.
    }
  };

  const go = (next: { root?: number; path?: string }) => {
    void navigate({ to: "/folders", search: { root: next.root ?? root?.id, path: (next.path ?? path) || undefined } });
  };
  const showFiles = () => filesRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  const open = (to: string) => go({ path: to });

  const playback = useFolderPlayback(root?.id ?? null);
  const pins = usePinnedFolders();
  const pinnedHere = useMemo(
    () => new Set(pins.filter((p) => p.root === root?.id).map((p) => p.path)),
    [pins, root?.id],
  );
  const togglePin = (target: DiskFolder) => {
    if (root) togglePinnedFolder({ root: root.id, path: target.path, name: target.name });
  };

  // Backspace climbs a folder, as it does in a file browser.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Backspace" || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable='true']")) return;
      if (!root || !path) return;
      event.preventDefault();
      void navigate({ to: "/folders", search: { root: root.id, path: parentPath(path) || undefined } });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [root, path, navigate]);

  if (tree.isPending || tree.isError || roots.length === 0 || !root) {
    return (
      <AppShell title="Folders" ownHeading>
        <PageBody className="md:pt-[calc(60px+1rem)]">
          {tree.isPending ? (
            <p className="py-32 text-center text-sm text-muted-foreground">Reading the folders…</p>
          ) : tree.isError ? (
            <p className="py-32 text-center text-sm text-muted-foreground">Couldn't load the folders.</p>
          ) : (
            <NoRoots />
          )}
        </PageBody>
      </AppShell>
    );
  }

  return (
    <AppShell title="Folders" ownHeading>
      <PageBody className="pb-24 md:pt-[calc(60px+1rem)]">
        {roots.length > 1 && (
          <div className="mb-4 flex flex-wrap gap-x-5 gap-y-2 text-sm">
            {roots.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => go({ root: r.id, path: "" })}
                className={cn(
                  "flex items-center gap-1.5 border-b-2 pb-1 transition-colors",
                  r.id === root.id
                    ? "border-primary text-foreground"
                    : "border-transparent text-muted-foreground hover:text-foreground",
                )}
              >
                <HardDrive className="size-3.5" />
                <span className="sensitive">{r.name}</span>
                <span className="text-xs tabular-nums opacity-60">{formatBytes(r.bytes)}</span>
              </button>
            ))}
          </div>
        )}

        <GlassBar
          root={root}
          folder={folder}
          path={path}
          hue={hue}
          metric={metric}
          onOpen={open}
          onLoose={showFiles}
          controls={
            <>
              {folder && folder.files > 0 && (
                <PlayButtons
                  busy={playback.busy}
                  path={path}
                  unwatched={folder.files - folder.watched}
                  onPlay={(mode) => void playback.play(path, mode)}
                />
              )}
              <SortMenu value={sort} onChange={setSort} />
              <FindFolder roots={roots} onOpen={(rootId, to) => go({ root: rootId, path: to })} hotkey />
            </>
          }
          compactControls={
            <>
              <SortMenu value={sort} onChange={setSort} iconOnly />
              <FindFolder roots={roots} onOpen={(rootId, to) => go({ root: rootId, path: to })} />
            </>
          }
        />

        <PinnedFolders
          roots={roots}
          pins={pins}
          current={{ root: root.id, path }}
          onOpen={(ref) => go({ root: ref.root, path: ref.path })}
        />

        {!folder ? (
          <Gone onBack={() => open("")} />
        ) : root.files + root.photos === 0 ? (
          <p className="py-24 text-center text-sm text-muted-foreground">
            Bare, for now. Run a scan and watch it fill up.
          </p>
        ) : (
          <>
            <section className="mt-8">
              <FolderWall
                key={path}
                folder={folder}
                path={path}
                metric={metric}
                sort={sort}
                pinned={pinnedHere}
                busy={playback.busy}
                onOpen={open}
                onLoose={showFiles}
                onPlay={(to, mode) => void playback.play(to, mode)}
                onTogglePin={togglePin}
              />
            </section>
            <section ref={filesRef} className="mt-16 scroll-mt-44">
              <Videos root={root} folder={folder} path={path} hue={hue} onOpen={open} />
            </section>
          </>
        )}
      </PageBody>
    </AppShell>
  );
}

/* ── Header ───────────────────────────────────────────────────────────── */

/** A colour for each folder, steady from visit to visit: from its path. */
function hueFor(path: string): number {
  let h = 0;
  for (const ch of path) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return path ? h : 0;
}

/**
 * The one header: a row flush with the page, where you are on the left and
 * what's in it and the controls on the right, with a strip under it showing
 * where the space goes. Pinned under the top bar below `xl`; from `xl` it
 * scrolls away and folds into the top bar.
 */
function GlassBar({
  root,
  folder,
  path,
  hue,
  metric,
  onOpen,
  onLoose,
  controls,
  compactControls,
}: {
  root: DiskRoot;
  folder: DiskFolder | null;
  path: string;
  hue: number;
  metric: Metric;
  onOpen: (path: string) => void;
  onLoose: () => void;
  controls: React.ReactNode;
  /** The same controls, as icons, for the copy in the top bar. */
  compactControls: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const merged = useScrolledUnderNav(ref);
  const upButton = (size: "sm" | "lg") => (
    <button
      type="button"
      disabled={!path}
      onClick={() => onOpen(parentPath(path))}
      title={path ? "Up a folder (⌫)" : undefined}
      aria-label="Up a folder"
      className={cn(
        "group grid shrink-0 place-items-center transition-colors disabled:cursor-default",
        size === "lg" ? "size-10 rounded-xl" : "size-8 rounded-lg",
      )}
      style={{ background: accent(hue, 0.16), color: accent(hue) }}
    >
      {path ? (
        <>
          <FolderOpen className={cn(size === "lg" ? "size-5" : "size-4", "group-hover:hidden")} />
          <CornerLeftUp className={cn(size === "lg" ? "size-5" : "size-4", "hidden group-hover:block")} />
        </>
      ) : (
        <HardDrive className={size === "lg" ? "size-5" : "size-4"} />
      )}
    </button>
  );
  return (
    // Pinned under the top bar on smaller screens. From `xl` the top bar has
    // room for it, so it scrolls away and folds into the top bar instead.
    <div ref={ref} className="sticky top-14 z-20 md:top-[68px] xl:relative xl:top-0">
      {merged && (
        <HeaderStart>
          {/* Kept to where you are: a rule off the logo, then the path. */}
          <div className="animate-fade-in flex w-full min-w-0 items-center gap-3">
            <span aria-hidden className="h-5 w-px shrink-0 bg-foreground/15" />
            <span className="shrink-0" style={{ color: accent(hue) }}>
              {path ? <FolderOpen className="size-4" /> : <HardDrive className="size-4" />}
            </span>
            <div className="min-w-0 [&_h1]:text-[15px] [&_span.sensitive]:text-[15px]">
              <PathBar root={root} path={path} onOpen={onOpen} />
            </div>
            {folder && (
              <span className="shrink-0 text-sm font-medium tabular-nums text-muted-foreground">
                {formatBytes(folder.bytes)}
              </span>
            )}
            <div className="ml-auto flex shrink-0 items-center gap-1">{compactControls}</div>
          </div>
          {/* The space strip runs along the top bar's whole bottom edge. */}
          {folder && (
            <div className="absolute inset-x-0 bottom-0 opacity-70 transition-opacity hover:opacity-100">
              <MiniBar folder={folder} metric={metric} onOpen={onOpen} onLoose={onLoose} thin />
            </div>
          )}
        </HeaderStart>
      )}
      {/* Part of the page, not a panel on it: no box, just a row and the strip
          under it. Below `xl`, where it stays pinned, the page's own colour
          behind it keeps what scrolls under it from showing through. */}
      <div className="bg-background/90 backdrop-blur-xl xl:bg-transparent xl:backdrop-blur-none">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3 py-3">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            {upButton("lg")}
            <PathBar root={root} path={path} onOpen={onOpen} heading />
          </div>
          {folder && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
              <span className="font-semibold tabular-nums text-foreground">{formatBytes(folder.bytes)}</span>
              <span className="tabular-nums">
                <span className="text-foreground">{folder.files.toLocaleString()}</span>{" "}
                {folder.files === 1 ? "video" : "videos"}
              </span>
              {folder.folders.length > 0 && (
                <span className="tabular-nums">
                  <span className="text-foreground">{folder.folders.length.toLocaleString()}</span>{" "}
                  {folder.folders.length === 1 ? "folder" : "folders"}
                </span>
              )}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">{controls}</div>
        </div>
        {/* Clipped to the bar's rounded bottom here rather than on the bar, so its menus can open past its edge. */}
        {folder && (
          <MiniBar
            folder={folder}
            metric={metric}
            onOpen={onOpen}
            onLoose={onLoose}
            stripClassName="overflow-hidden rounded-full"
          />
        )}
      </div>
    </div>
  );
}

/** Where you are, as a file manager's path bar: the parents small, the folder bold. */
/**
 * True once the element has scrolled up out of sight under the top bar, which
 * only happens where it isn't pinned (from `xl`).
 */
function useScrolledUnderNav(ref: React.RefObject<HTMLElement | null>): boolean {
  const [under, setUnder] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      ([entry]) => setUnder(!entry.isIntersecting && entry.boundingClientRect.top < 60),
      { rootMargin: "-60px 0px 0px 0px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return under;
}

function PathBar({
  root,
  path,
  onOpen,
  heading = false,
}: {
  root: DiskRoot;
  path: string;
  onOpen: (path: string) => void;
  /** The page's heading; the copy in the top bar isn't. */
  heading?: boolean;
}) {
  const Name = heading ? "h1" : "span";
  const all = crumbs(path);
  const current = all.at(-1);
  return (
    <nav className="flex min-w-0 items-center gap-1 text-sm">
      {path && (
        <button
          type="button"
          onClick={() => onOpen("")}
          className="sensitive shrink-0 text-muted-foreground transition-colors hover:text-foreground"
        >
          {root.name}
        </button>
      )}
      {all.slice(0, -1).map((crumb) => (
        <span key={crumb.path} className="flex min-w-0 items-center gap-1">
          <ChevronRight className="size-3.5 shrink-0 text-muted-foreground/50" />
          <button
            type="button"
            onClick={() => onOpen(crumb.path)}
            className="sensitive min-w-0 max-w-40 truncate text-muted-foreground transition-colors hover:text-foreground"
          >
            {crumb.name}
          </button>
        </span>
      ))}
      {path && <ChevronRight className="size-3.5 shrink-0 text-muted-foreground/50" />}
      <Name className="sensitive min-w-0 truncate text-lg font-semibold tracking-tight">
        {current?.name ?? root.name}
      </Name>
    </nav>
  );
}

/**
 * Along the bar's bottom edge: a part per folder, in the tiles' colours,
 * sized by the chosen measure. Thickens when pointed at; clicking opens.
 */
function MiniBar({
  folder,
  metric,
  onOpen,
  onLoose,
  stripClassName,
  thin = false,
}: {
  folder: DiskFolder;
  metric: Metric;
  onOpen: (path: string) => void;
  onLoose: () => void;
  /** For clipping the strip to its container's corners, without clipping the label. */
  stripClassName?: string;
  /** A hairline at rest, for the top bar's edge. */
  thin?: boolean;
}) {
  // The part pointed at, and where its middle is, for the label under it.
  const [hover, setHover] = useState<{ key: string; x: number } | null>(null);
  const total = metricOf(folder, metric);
  const tiles = tilesFor(folder, metric).filter((t) => t.value > 0);
  if (total <= 0 || tiles.length === 0) return null;
  const label = (value: number) => (metric === "bytes" ? formatBytes(value) : value.toLocaleString());
  const percent = (value: number) => {
    const p = (value / total) * 100;
    return p < 0.1 ? "<0.1%" : `${p.toFixed(p < 10 ? 1 : 0)}%`;
  };
  const focused = hover && tiles.find((t) => t.key === hover.key);
  const point = (key: string, el: HTMLElement) => setHover({ key, x: el.offsetLeft + el.offsetWidth / 2 });

  return (
    <div className="relative" onMouseLeave={() => setHover(null)}>
      <div className={stripClassName}>
        <div
          key={folder.path}
          className={cn(
            "strip-in flex w-full gap-px transition-[height] duration-200 hover:h-2.5",
            thin ? "h-[2px]" : "h-1",
          )}
        >
          {tiles.map((tile) => (
            <button
              key={tile.key}
              type="button"
              aria-label={`${tile.name}: ${label(tile.value)}, ${percent(tile.value)}`}
              onMouseEnter={(event) => point(tile.key, event.currentTarget)}
              onFocus={(event) => point(tile.key, event.currentTarget)}
              onBlur={() => setHover(null)}
              onClick={() => (tile.folder ? onOpen(tile.folder.path) : onLoose())}
              className={cn(
                "h-full min-w-[2px] transition-opacity",
                hover && hover.key !== tile.key ? "opacity-40" : "opacity-90",
              )}
              style={{ flexGrow: tile.value, flexBasis: 0, background: accent(tile.colour) }}
            />
          ))}
        </div>
      </div>
      {/* The name, just under the part pointed at; kept clear of the ends. */}
      {focused && hover && (
        <div
          role="tooltip"
          className="pointer-events-none absolute top-full z-30 mt-2 -translate-x-1/2 whitespace-nowrap rounded-full border border-border bg-popover/95 px-3 py-1.5 text-xs shadow-xl backdrop-blur"
          style={{ left: `clamp(120px, ${hover.x}px, calc(100% - 120px))` }}
        >
          <span className="flex items-center gap-2">
            <span className="size-2 shrink-0 rounded-full" style={{ background: accent(focused.colour) }} />
            <span className="sensitive max-w-56 truncate font-semibold text-foreground">{focused.name}</span>
            <span className="tabular-nums text-muted-foreground">
              {label(focused.value)} · {percent(focused.value)}
            </span>
          </span>
        </div>
      )}
    </div>
  );
}

/** Play the open folder through, shuffle it, or pick it up where you left off. */
function PlayButtons({
  busy,
  path,
  unwatched,
  onPlay,
}: {
  busy: string | null;
  path: string;
  unwatched: number;
  onPlay: (mode: FolderPlayMode) => void;
}) {
  const modes: { mode: FolderPlayMode; label: string; icon: React.ReactNode }[] = [
    { mode: "all", label: "Play all", icon: <Play className="size-4 fill-current" /> },
    { mode: "shuffle", label: "Shuffle", icon: <Shuffle className="size-4" /> },
    ...(unwatched > 0
      ? [
          {
            mode: "resume" as const,
            label: `Resume · ${unwatched.toLocaleString()} unwatched`,
            icon: <StepForward className="size-4" />,
          },
        ]
      : []),
  ];
  return (
    <div className="flex items-center rounded-full bg-primary/12 p-0.5">
      {modes.map(({ mode, label, icon }) => (
        <button
          key={mode}
          type="button"
          title={label}
          aria-label={label}
          onClick={() => onPlay(mode)}
          className="grid size-8 place-items-center rounded-full text-primary transition-colors hover:bg-primary hover:text-primary-foreground"
        >
          {busy === `${path}\u0000${mode}` ? <Loader2 className="size-4 animate-spin" /> : icon}
        </button>
      ))}
    </div>
  );
}

/** Under the bar: the pinned folders, as chips to jump straight to. Nothing when there are none. */
function PinnedFolders({
  roots,
  pins,
  current,
  onOpen,
}: {
  roots: DiskRoot[];
  pins: FolderRef[];
  current: { root: number; path: string };
  onOpen: (ref: FolderRef) => void;
}) {
  if (pins.length === 0) return null;
  const rootName = (id: number) => (roots.length > 1 ? roots.find((r) => r.id === id)?.name : undefined);
  return (
    <ul className="mt-4 flex flex-wrap items-center gap-2" aria-label="Pinned folders">
      {pins.map((ref) => {
        const here = ref.root === current.root && ref.path === current.path;
        return (
          <li key={`${ref.root}:${ref.path}`}>
            <button
              type="button"
              onClick={() => onOpen(ref)}
              title={`${rootName(ref.root) ? `${rootName(ref.root)} / ` : ""}${ref.path}`}
              className={cn(
                "flex items-center gap-1.5 rounded-full py-1.5 pl-2.5 pr-3 text-sm transition-colors",
                here ? "bg-primary/15 text-primary" : "bg-muted/60 hover:bg-accent",
              )}
            >
              <Pin className="size-3.5 text-primary" />
              <span className="sensitive max-w-44 truncate">{ref.name}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

const SORT_STORAGE = "folders-sort";

function readSort(): FolderSort {
  try {
    const stored = localStorage.getItem(SORT_STORAGE);
    return FOLDER_SORTS.some((sort) => sort.key === stored) ? (stored as FolderSort) : "size";
  } catch {
    return "size";
  }
}

/** How the tiles are ordered: a small menu behind a button naming the current order. */
function SortMenu({
  value,
  onChange,
  iconOnly = false,
}: {
  value: FolderSort;
  onChange: (sort: FolderSort) => void;
  /** Just the icon, for the top bar; the order is named in its tooltip. */
  iconOnly?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  const current = FOLDER_SORTS.find((sort) => sort.key === value) ?? FOLDER_SORTS[0];
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        title={`Sort folders: ${current.label}`}
        onClick={() => setOpen((o) => !o)}
        className={cn(
          "flex h-9 items-center gap-1.5 rounded-full text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
          iconOnly ? "w-9 justify-center" : "px-3",
          open && "bg-accent text-foreground",
        )}
      >
        <ArrowDownWideNarrow className="size-4" />
        {!iconOnly && <span>{current.label}</span>}
      </button>
      {open && (
        <ul
          role="menu"
          className="animate-fade-in absolute right-0 top-full z-30 mt-2 w-48 rounded-xl border border-border bg-popover p-1 text-sm shadow-xl"
        >
          {FOLDER_SORTS.map((sort) => (
            <li key={sort.key}>
              <button
                type="button"
                role="menuitemradio"
                aria-checked={sort.key === value}
                onClick={() => {
                  onChange(sort.key);
                  setOpen(false);
                }}
                className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left hover:bg-accent"
              >
                {sort.label}
                {sort.key === value && <Check className="size-4 text-primary" />}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function FindFolder({
  roots,
  onOpen,
  hotkey = false,
}: {
  roots: DiskRoot[];
  onOpen: (root: number, path: string) => void;
  /** Opens on "/" from anywhere on the page; for one of the copies only. */
  hotkey?: boolean;
}) {
  const [query, setQuery] = useState("");
  const matches = useMemo(
    () => roots.flatMap((root) => searchFolders(root, query, 12).map((folder) => ({ root, folder }))).slice(0, 12),
    [roots, query],
  );
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!hotkey) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      if ((event.target as HTMLElement | null)?.closest("input, textarea, select, [contenteditable='true']")) return;
      event.preventDefault();
      setOpen(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [hotkey]);
  const close = () => {
    setQuery("");
    setOpen(false);
  };
  return (
    <div className="relative">
      {/* An icon until it's wanted; opens into the field. */}
      {open ? (
        <label className="animate-fade-in flex w-56 items-center gap-2 rounded-full border border-border px-3 py-1.5 text-sm focus-within:border-foreground/30">
          <Search className="size-4 shrink-0 text-muted-foreground" />
          <input
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onBlur={() => !query.trim() && setOpen(false)}
            onKeyDown={(event) => {
              if (event.key === "Escape") close();
              if (event.key === "Enter" && matches[0]) {
                onOpen(matches[0].root.id, matches[0].folder.path);
                close();
              }
            }}
            placeholder="Find a folder"
            className="w-full bg-transparent outline-none placeholder:text-muted-foreground"
          />
        </label>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Find a folder"
          title={hotkey ? "Find a folder (/)" : "Find a folder"}
          className="grid size-9 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <Search className="size-4" />
        </button>
      )}
      {query.trim() && (
        <ul className="absolute right-0 top-full z-30 mt-2 max-h-80 w-72 overflow-y-auto rounded-lg border border-border bg-popover p-1 text-sm shadow-xl">
          {matches.length === 0 && <li className="px-3 py-2 text-muted-foreground">No folder by that name.</li>}
          {matches.map(({ root, folder }) => (
            <li key={`${root.id}:${folder.path}`}>
              <button
                type="button"
                onClick={() => {
                  onOpen(root.id, folder.path);
                  close();
                }}
                className="w-full rounded-md px-3 py-2 text-left hover:bg-accent"
              >
                <span className="sensitive block truncate font-medium">{folder.name}</span>
                <span className="sensitive block truncate text-xs text-muted-foreground">
                  {root.name}
                  {parentPath(folder.path) ? `/${parentPath(folder.path)}` : ""} · {countLabel(folder).toLowerCase()}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ── The videos in the open folder ────────────────────────────────────── */

/** How the file list is shown: its order, whether watched ones are hidden, rows or a grid. */
type FilesView = { sort: FileSort; unwatchedOnly: boolean; grid: boolean };
const FILES_VIEW_STORAGE = "folders-files-view";

function readFilesView(): FilesView {
  const fallback: FilesView = { sort: "name", unwatchedOnly: false, grid: false };
  try {
    const raw = JSON.parse(localStorage.getItem(FILES_VIEW_STORAGE) ?? "null") as Partial<FilesView> | null;
    return {
      sort: FILE_SORTS.some((s) => s.key === raw?.sort) ? (raw!.sort as FileSort) : fallback.sort,
      unwatchedOnly: raw?.unwatchedOnly === true,
      grid: raw?.grid === true,
    };
  } catch {
    return fallback;
  }
}

function Videos({
  root,
  folder,
  path,
  hue,
  onOpen,
}: {
  root: DiskRoot;
  folder: DiskFolder;
  path: string;
  hue: number;
  onOpen: (path: string) => void;
}) {
  const { toast } = useToast();
  const files = useDiskFiles(root.id, path);
  const [view, setViewState] = useState<FilesView>(readFilesView);
  const setView = (patch: Partial<FilesView>) => {
    const next = { ...view, ...patch };
    setViewState(next);
    try {
      localStorage.setItem(FILES_VIEW_STORAGE, JSON.stringify(next));
    } catch {
      // Not remembered in a private window.
    }
  };
  const all = files.data?.files ?? [];
  const videos = sortFiles(view.unwatchedOnly ? all.filter((f) => !f.watched) : all, view.sort);
  const photos = files.data?.photos;
  const fullPath = path ? `${root.fullPath.replace(/\/$/, "")}/${path}` : root.fullPath;

  return (
    <>
      <div className="mb-6">
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
          {/* At the top of a scan folder these have no folder of their own: loose.
              Anywhere deeper they're simply that folder's videos. */}
          <div className="flex min-w-0 items-end gap-4">
            <span
              className="bg-clip-text text-6xl font-black leading-[0.8] tabular-nums tracking-tighter text-transparent"
              style={{ backgroundImage: `linear-gradient(180deg, ${accent(hue)}, ${accent(hue, 0.35)})` }}
            >
              {files.isPending ? "–" : all.length.toLocaleString()}
            </span>
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">
                {path
                  ? all.length === 1
                    ? "Video directly in"
                    : "Videos directly in"
                  : "At the top of the scan folder"}
              </p>
              <h2 className="sensitive mt-1 truncate text-2xl font-bold tracking-tight">
                {path ? folder.name : "Loose files"}
              </h2>
            </div>
          </div>
          <div className="flex min-w-0 max-w-full items-center gap-1 rounded-full bg-muted/60 py-1 pl-3.5 pr-1 text-xs text-muted-foreground backdrop-blur">
            <code className="sensitive min-w-0 truncate font-mono">{fullPath}</code>
            <button
              type="button"
              aria-label="Copy path"
              title="Copy path"
              onClick={() => {
                void navigator.clipboard?.writeText(fullPath);
                toast({ title: "Path copied" });
              }}
              className="grid size-6 shrink-0 place-items-center rounded-full transition-colors hover:bg-background hover:text-foreground"
            >
              <Copy className="size-3.5" />
            </button>
          </div>
        </div>
        <div
          className="mt-5 h-px"
          style={{ background: `linear-gradient(90deg, ${accent(hue, 0.7)}, transparent 70%)` }}
        />
      </div>
      {photos && photos.count > 0 && <PhotoStrip photos={photos} />}
      {all.length > 1 && <FilesToolbar view={view} onChange={setView} />}
      {files.isPending ? (
        <p className="py-6 text-sm text-muted-foreground">Loading…</p>
      ) : all.length > 0 && videos.length === 0 ? (
        <p className="py-6 text-sm text-muted-foreground">
          Everything here is watched.{" "}
          <button
            type="button"
            onClick={() => setView({ unwatchedOnly: false })}
            className="text-foreground underline underline-offset-2"
          >
            Show all
          </button>
        </p>
      ) : videos.length === 0 ? (
        <p className="py-6 text-sm text-muted-foreground">
          {photos && photos.count > 0
            ? "No videos here, only photos."
            : !path
              ? "No loose files: every video here is in a folder."
              : folder.folders.length > 0
                ? "No videos directly in this folder. They're in the folders above."
                : "No videos in this folder."}
        </p>
      ) : (
        <ul
          className={cn(
            view.grid
              ? "grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-x-4 gap-y-6"
              : "grid gap-x-10 lg:grid-cols-2",
            files.isPlaceholderData && "opacity-50",
          )}
        >
          {videos.map((file) =>
            view.grid ? (
              <FileCard key={file.id} file={file} onOpen={onOpen} />
            ) : (
              <FileRow key={file.id} file={file} onOpen={onOpen} />
            ),
          )}
        </ul>
      )}
    </>
  );
}

/** The photos sitting in the folder: a glimpse, and the album they make. */
function PhotoStrip({ photos }: { photos: DiskPhotos }) {
  const more = photos.count - photos.sample.length;
  return (
    <div className="mb-8 mt-4">
      <div className="mb-3 flex items-baseline justify-between gap-4">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-muted-foreground">
          Photos <span className="tabular-nums">{photos.count.toLocaleString()}</span>
        </p>
        {photos.album && (
          <Link
            to="/album/$albumId"
            params={{ albumId: String(photos.album.id) }}
            className="group flex items-center gap-1 text-sm font-medium hover:text-primary"
          >
            Open the album <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
          </Link>
        )}
      </div>
      <div className="flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none]">
        {photos.sample.map((photo) => {
          const img = (
            <img
              src={thumbnailUrl(photo, "small")}
              alt=""
              loading="lazy"
              className="h-28 w-auto min-w-20 max-w-48 rounded-md object-cover transition-transform duration-300 hover:scale-[1.03]"
            />
          );
          return photos.album ? (
            <Link
              key={photo.id}
              to="/album/$albumId"
              params={{ albumId: String(photos.album.id) }}
              className="shrink-0"
            >
              {img}
            </Link>
          ) : (
            <span key={photo.id} className="shrink-0">
              {img}
            </span>
          );
        })}
        {more > 0 && (
          <span className="grid h-28 w-24 shrink-0 place-items-center rounded-md bg-muted text-sm tabular-nums text-muted-foreground">
            +{more.toLocaleString()}
          </span>
        )}
      </div>
    </div>
  );
}

/** Sort, unwatched only, rows or grid: one quiet line above the list. */
function FilesToolbar({ view, onChange }: { view: FilesView; onChange: (patch: Partial<FilesView>) => void }) {
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-3 text-sm">
      <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Sort videos">
        {FILE_SORTS.map((sort) => (
          <button
            key={sort.key}
            type="button"
            aria-pressed={view.sort === sort.key}
            onClick={() => onChange({ sort: sort.key })}
            className={cn(
              "rounded-full px-3 py-1 transition-colors",
              view.sort === sort.key
                ? "bg-foreground text-background"
                : "text-muted-foreground hover:bg-accent hover:text-foreground",
            )}
          >
            {sort.label}
          </button>
        ))}
      </div>
      <div className="flex items-center gap-2">
        <button
          type="button"
          aria-pressed={view.unwatchedOnly}
          onClick={() => onChange({ unwatchedOnly: !view.unwatchedOnly })}
          className={cn(
            "flex items-center gap-1.5 rounded-full px-3 py-1 transition-colors",
            view.unwatchedOnly
              ? "bg-primary/15 text-primary"
              : "text-muted-foreground hover:bg-accent hover:text-foreground",
          )}
        >
          <EyeOff className="size-3.5" /> Unwatched only
        </button>
        <div className="flex rounded-full bg-muted/60 p-0.5">
          {[
            { grid: false, label: "Rows", icon: <Rows3 className="size-3.5" /> },
            { grid: true, label: "Grid", icon: <LayoutGrid className="size-3.5" /> },
          ].map((option) => (
            <button
              key={option.label}
              type="button"
              title={option.label}
              aria-label={option.label}
              aria-pressed={view.grid === option.grid}
              onClick={() => onChange({ grid: option.grid })}
              className={cn(
                "grid size-7 place-items-center rounded-full transition-colors",
                view.grid === option.grid
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {option.icon}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/** How far into an unfinished video you are, 0 to 1. */
const progressOf = (file: DiskFile) =>
  !file.watched && file.durationSeconds && file.positionSeconds > 0
    ? Math.min(1, file.positionSeconds / file.durationSeconds)
    : 0;

/** A file's thumbnail with its progress and watched mark. */
function FileThumb({ file, className }: { file: DiskFile; className?: string }) {
  const progress = progressOf(file);
  return (
    <div className={cn("relative aspect-video shrink-0 overflow-hidden rounded-md bg-muted", className)}>
      <img
        src={thumbnailUrl(file, "small")}
        alt=""
        loading="lazy"
        className="size-full object-cover transition-transform duration-500 group-hover:scale-105"
      />
      {progress > 0 && (
        <span className="absolute inset-x-0 bottom-0 h-0.5 bg-black/40">
          <span className="block h-full bg-primary" style={{ width: `${progress * 100}%` }} />
        </span>
      )}
      {file.watched && (
        <span
          className="absolute right-1.5 top-1.5 grid size-5 place-items-center rounded-full bg-black/60 text-white"
          title="Watched"
        >
          <Check className="size-3" />
        </span>
      )}
    </div>
  );
}

/**
 * What's worth flagging about a file: the same name used elsewhere (likely
 * the same video twice), and, for one loose at the top, where it probably
 * belongs.
 */
function FileNotes({ file, onOpen }: { file: DiskFile; onOpen: (path: string) => void }) {
  if (file.elsewhere.length === 0 && !file.suggestion) return null;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
      {file.elsewhere.length > 0 && (
        <span
          className="flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-amber-600 dark:text-amber-400"
          title={`Same file name:\n${file.elsewhere.join("\n")}`}
        >
          <Copy className="size-3" />
          <span className="sensitive max-w-64 truncate">
            Also in {parentPath(file.elsewhere[0]) || "the top folder"}
            {file.elsewhere.length > 1 ? ` +${file.elsewhere.length - 1}` : ""}
          </span>
        </span>
      )}
      {file.suggestion &&
        (file.suggestion.exists ? (
          <button
            type="button"
            onClick={() => onOpen(file.suggestion!.name)}
            className="flex items-center gap-1 rounded-full bg-primary/12 px-2 py-0.5 text-primary transition-colors hover:bg-primary/20"
            title="Its name matches this folder"
          >
            <FolderInput className="size-3" />
            <span className="sensitive">Belongs in {file.suggestion.name}?</span>
          </button>
        ) : (
          <span
            className="flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-muted-foreground"
            title="Its name matches this performer, who has no folder yet"
          >
            <FolderInput className="size-3" />
            <span className="sensitive">A folder for {file.suggestion.name}?</span>
          </span>
        ))}
    </div>
  );
}

function FileRow({ file, onOpen }: { file: DiskFile; onOpen: (path: string) => void }) {
  const ext = extension(file.name);
  const length = formatDuration(file.durationSeconds);
  const titleDiffers = file.title.trim() && !file.name.toLowerCase().startsWith(file.title.trim().toLowerCase());

  return (
    <li className="border-b border-border/40 py-3">
      <Link to="/watch/$itemId" params={{ itemId: String(file.id) }} className="group flex items-center gap-4">
        <FileThumb file={file} className="w-32 sm:w-40" />
        <div className="min-w-0 flex-1">
          <p className="sensitive truncate font-mono text-[13px] group-hover:underline group-hover:underline-offset-4">
            {file.name}
          </p>
          {titleDiffers && <p className="sensitive mt-0.5 truncate text-sm text-muted-foreground">{file.title}</p>}
          <p className="mt-1.5 flex flex-wrap items-center gap-x-3 text-xs tabular-nums text-muted-foreground">
            {ext && <span className="rounded bg-muted px-1.5 py-px font-semibold tracking-wide">{ext}</span>}
            {length && <span>{length}</span>}
            <span>{formatBytes(file.sizeBytes)}</span>
            <span>
              {new Date(file.modifiedAt).toLocaleDateString(undefined, {
                year: "numeric",
                month: "short",
                day: "numeric",
              })}
            </span>
          </p>
        </div>
      </Link>
      <div className="pl-36 sm:pl-44">
        <FileNotes file={file} onOpen={onOpen} />
      </div>
    </li>
  );
}

function FileCard({ file, onOpen }: { file: DiskFile; onOpen: (path: string) => void }) {
  const length = formatDuration(file.durationSeconds);
  return (
    <li>
      <Link to="/watch/$itemId" params={{ itemId: String(file.id) }} className="group block">
        <div className="relative">
          <FileThumb file={file} className="w-full rounded-lg" />
          {length && (
            <span className="absolute bottom-1.5 right-1.5 rounded bg-black/70 px-1.5 py-0.5 text-[11px] tabular-nums text-white">
              {length}
            </span>
          )}
        </div>
        <p className="sensitive mt-2 line-clamp-2 break-all font-mono text-[12.5px] leading-snug group-hover:underline group-hover:underline-offset-4">
          {file.name}
        </p>
        <p className="mt-1 text-xs tabular-nums text-muted-foreground">{formatBytes(file.sizeBytes)}</p>
      </Link>
      <FileNotes file={file} onOpen={onOpen} />
    </li>
  );
}

/* ── Empty states ─────────────────────────────────────────────────────── */

function NoRoots() {
  return (
    <div className="py-32 text-center">
      <p className="text-4xl font-black tracking-tight">Nowhere to hide anything yet.</p>
      <p className="mt-3 text-sm text-muted-foreground">
        Add a scan folder in{" "}
        <Link to="/settings" search={{ tab: "library" }} className="text-foreground underline underline-offset-2">
          Library settings
        </Link>{" "}
        and it shows up here after a scan.
      </p>
    </div>
  );
}

function Gone({ onBack }: { onBack: () => void }) {
  return (
    <div className="py-24">
      <p className="text-3xl font-bold tracking-tight">Vanished without a trace.</p>
      <p className="mt-2 text-sm text-muted-foreground">
        It may have been renamed or emptied since the last scan.{" "}
        <button type="button" onClick={onBack} className="text-foreground underline underline-offset-2">
          Back to the top
        </button>
      </p>
    </div>
  );
}
