// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpRight,
  ChevronRight,
  Copy,
  Folder,
  ListVideo,
  Loader2,
  Pin,
  PinOff,
  Play,
  Shuffle,
  StepForward,
} from "lucide-react";
import type { FolderPlayMode } from "@/lib/folderPlayback";
import type { DiskFolder } from "@/lib/diskApi";
import {
  accent,
  metricOf,
  nearestTile,
  packTiles,
  sortTiles,
  tilesFor,
  type FolderSort,
  type Metric,
  type Placed,
  type Tile,
} from "@/lib/folderLayout";
import { thumbnailUrl } from "@/lib/mediaItemApi";
import { formatBytes } from "@/lib/statsApi";
import { cn } from "@/lib/utils";

/**
 * The open folder's folders as a wall: tiles of a few sizes packed with no
 * holes, running down the page. Every tile wears a cover with the name and
 * numbers over it; pointing at one dims the rest and flicks through a few of
 * its videos, and offers to play it through, shuffle it, pick it up where you
 * left off, or pin it to the front. Clicking goes straight in; the arrow keys
 * move between tiles. Folders holding no videos are tucked into a note at the
 * end, and at the top of a scan folder, files with no folder of their own are
 * a "Loose files" tile.
 */
export function FolderWall({
  folder,
  path,
  metric,
  sort,
  pinned,
  busy,
  onOpen,
  onLoose,
  onPlay,
  onTogglePin,
}: {
  folder: DiskFolder;
  path: string;
  metric: Metric;
  sort: FolderSort;
  /** Paths of the pinned folders in this scan folder. */
  pinned: ReadonlySet<string>;
  /** The folder and mode being started, while its videos load. */
  busy: string | null;
  onOpen: (path: string) => void;
  onLoose: () => void;
  onPlay: (path: string, mode: FolderPlayMode) => void;
  onTogglePin: (folder: DiskFolder) => void;
}) {
  const all = useMemo(() => sortTiles(tilesFor(folder, metric), sort, pinned), [folder, metric, sort, pinned]);
  // Folders with no videos (photos only) aren't worth a tile while others
  // have some: they wait in a note at the end.
  const withVideos = all.filter((t) => t.kind === "loose" || t.counts.files > 0);
  const tiles = withVideos.some((t) => t.kind === "folder") ? withVideos : all;
  const tucked = all.filter((t) => !tiles.includes(t));

  // A grid of ~180px columns; a tile spans 2
  // (about 370px) or 3 (about 560px) and as many
  // rows. Rows are set from the measured column width so every tile, whatever
  // its size, keeps the 16:9 shape of a video frame, so covers show whole rather than cropped.
  const grid = useRef<HTMLDivElement>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [shape, setShape] = useState({ cols: 8, unit: 140 });
  useEffect(() => {
    const el = grid.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      const width = el.clientWidth;
      // Never 7: with tiles 2 and 3 wide, seven columns keep leaving gaps
      // only a small tile fits, so big ones would keep shrinking.
      const fit = Math.max(2, Math.round((width + GAP) / (UNIT + GAP)));
      const cols = fit === 7 ? 8 : fit;
      const unit = (width - GAP * (cols - 1)) / cols;
      setShape({ cols, unit });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [tiles.length]);

  // New sizes on every load (and every folder opened), steady while it's open.
  const [seed] = useState(() => Math.floor(Math.random() * 2 ** 32));

  // Where each tile goes: placed here rather than by the browser's packing,
  // which leaves holes around squares of mixed sizes.
  const placed = useMemo(
    () =>
      packTiles(
        tiles.map((tile) => Math.min(sizeOf(tile.key, seed), shape.cols)),
        shape.cols,
      ),
    [tiles, shape.cols, seed],
  );

  // Arrow keys: to the nearest tile that way, by the centres of where they sit.
  const onKeyDown = (event: React.KeyboardEvent) => {
    const step = ARROWS[event.key];
    const from = Number((event.target as HTMLElement).dataset.tileIndex);
    if (!step || Number.isNaN(from)) return;
    const next = nearestTile(placed, from, step);
    if (next === null) return;
    event.preventDefault();
    grid.current?.querySelector<HTMLElement>(`[data-tile-index="${next}"]`)?.focus();
  };

  // A folder with no folders inside: nothing for the wall; its files are listed below.
  if (tiles.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        No folders inside{folder.files + folder.photos > 0 ? ". Its files are below." : "."}
      </p>
    );
  }

  return (
    <div>
      <div
        key={path}
        ref={grid}
        role="grid"
        aria-label="Folders"
        onMouseLeave={() => setHovered(null)}
        onKeyDown={onKeyDown}
        className="grid"
        style={{
          gap: GAP,
          gridTemplateColumns: `repeat(${shape.cols}, minmax(0, 1fr))`,
          // Worked out here rather than stored, so a change of shape always shows.
          gridAutoRows: `${(shape.unit * 9) / 16}px`,
        }}
      >
        {tiles.map((tile, index) => (
          <TileView
            key={tile.key}
            tile={tile}
            index={index}
            place={placed[index]}
            hovered={hovered === tile.key}
            dimmed={hovered !== null && hovered !== tile.key}
            onHover={setHovered}
            metric={metric}
            parentCover={folder.looseCover}
            pinned={tile.folder !== null && pinned.has(tile.folder.path)}
            busy={busy}
            onClick={() => (tile.folder ? onOpen(tile.folder.path) : onLoose())}
            onPlay={onPlay}
            onTogglePin={onTogglePin}
          />
        ))}
      </div>
      {tucked.length > 0 && <Tucked tiles={tucked} onOpen={onOpen} />}
    </div>
  );
}

/** Which way each arrow key goes, as a unit step in columns and rows. */
const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/** The folders with no videos, kept out of the wall: a line that opens into a list. */
function Tucked({ tiles, onOpen }: { tiles: Tile<DiskFolder>[]; onOpen: (path: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-5 text-sm text-muted-foreground">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-1.5 transition-colors hover:text-foreground"
      >
        <ChevronRight className={cn("size-4 transition-transform", open && "rotate-90")} />
        {tiles.length} {tiles.length === 1 ? "folder" : "folders"} with no videos
      </button>
      {open && (
        <ul className="animate-fade-in mt-3 flex flex-wrap gap-2">
          {tiles.map((tile) => (
            <li key={tile.key}>
              <button
                type="button"
                onClick={() => tile.folder && onOpen(tile.folder.path)}
                className="flex items-center gap-2 rounded-full bg-muted/60 px-3 py-1.5 text-foreground transition-colors hover:bg-accent"
              >
                <Folder className="size-3.5 text-muted-foreground" />
                <span className="sensitive max-w-56 truncate">{tile.name}</span>
                <span className="tabular-nums text-xs text-muted-foreground">
                  {tile.counts.photos > 0
                    ? `${tile.counts.photos.toLocaleString()} ${tile.counts.photos === 1 ? "photo" : "photos"}`
                    : "empty"}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The grid's column, at its narrowest, and the gap between tiles. */
const UNIT = 180;
const GAP = 12;

/**
 * How many columns (and rows) a tile spans: 2, or 3 for about two in five —
 * half as big again, the same shape. Never smaller than about 370px.
 * Picked by a hash of the name mixed with a seed drawn fresh on every load,
 * so the wall is shuffled each time but holds still while you're on it.
 */
function sizeOf(key: string, seed: number): number {
  let h = (2166136261 ^ seed) >>> 0;
  for (const ch of key) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return h % 5 < 3 ? 2 : 3;
}

/** A tile counts videos only; photos aren't worth the room. */
function videoLabel(files: number): string {
  return files === 0 ? "No videos" : `${files.toLocaleString()} ${files === 1 ? "video" : "videos"}`;
}

/** How long a pointer rests on a tile before it starts flicking through, and how fast. */
const PREVIEW_DELAY = 450;
const PREVIEW_EVERY = 900;

function Cover({
  tile,
  parentCover,
  hovered,
  className,
}: {
  tile: Tile<DiskFolder>;
  parentCover: DiskFolder["cover"];
  /** Pointed at: flick through a few of its videos. */
  hovered: boolean;
  className?: string;
}) {
  const cover = tile.folder ? tile.folder.cover : parentCover;
  // The cover, then the previews that aren't it.
  const frames = useMemo(() => {
    const list = cover ? [cover] : [];
    for (const p of tile.folder?.previews ?? []) if (!list.some((f) => f.id === p.id)) list.push(p);
    return list;
  }, [cover, tile.folder]);
  // Only loaded once it's been pointed at, so the wall doesn't fetch them all up front.
  const [warm, setWarm] = useState(false);
  const [frame, setFrame] = useState(0);
  useEffect(() => {
    if (!hovered || frames.length < 2 || document.documentElement.dataset.motion) return;
    let interval: number | undefined;
    const start = window.setTimeout(() => {
      setWarm(true);
      interval = window.setInterval(() => setFrame((f) => (f + 1) % frames.length), PREVIEW_EVERY);
    }, PREVIEW_DELAY);
    return () => {
      window.clearTimeout(start);
      window.clearInterval(interval);
      setFrame(0);
    };
  }, [hovered, frames.length]);

  if (!cover) {
    return (
      <div
        className={cn("size-full", className)}
        style={{ background: `linear-gradient(135deg, ${accent(tile.colour, 0.55)}, ${accent(tile.colour, 0.12)})` }}
      />
    );
  }
  return (
    <div className={cn("relative size-full", className)}>
      {frames.map((f, i) =>
        i === 0 || warm ? (
          <img
            key={f.id}
            src={thumbnailUrl(f, "medium")}
            alt=""
            loading="lazy"
            draggable={false}
            className={cn(
              "absolute inset-0 size-full object-cover transition-opacity duration-500",
              i === frame ? "opacity-100" : "opacity-0",
            )}
          />
        ) : null,
      )}
      {/* Which picture it's on, while flicking. */}
      {warm && hovered && frames.length > 1 && (
        <span className="absolute inset-x-0 top-0 flex gap-1 px-3 pt-2">
          {frames.map((f, i) => (
            <span
              key={f.id}
              className={cn("h-0.5 flex-1 rounded-full transition-colors", i === frame ? "bg-white" : "bg-white/30")}
            />
          ))}
        </span>
      )}
    </div>
  );
}

function TileView({
  tile,
  index,
  place,
  hovered,
  dimmed,
  onHover,
  metric,
  parentCover,
  pinned,
  busy,
  onClick,
  onPlay,
  onTogglePin,
}: {
  tile: Tile<DiskFolder>;
  index: number;
  /** Where it sits in the grid; it spans `size` columns and as many rows. */
  place: Placed;
  hovered: boolean;
  dimmed: boolean;
  onHover: (key: string | null) => void;
  metric: Metric;
  parentCover: DiskFolder["cover"];
  pinned: boolean;
  busy: string | null;
  onClick: () => void;
  onPlay: (path: string, mode: FolderPlayMode) => void;
  onTogglePin: (folder: DiskFolder) => void;
}) {
  const folder = tile.folder;
  const size = place.size;
  const watched = folder && folder.files ? folder.watched / folder.files : 0;
  const value = metric === "bytes" ? formatBytes(tile.counts.bytes) : metricOf(tile.counts, metric).toLocaleString();
  const unwatched = folder ? folder.files - folder.watched : 0;

  return (
    <div
      role="gridcell"
      onMouseEnter={() => onHover(tile.key)}
      className={cn(
        "folder-tile group relative overflow-hidden rounded-xl bg-muted text-white transition-[opacity,filter] duration-300",
        dimmed && "opacity-45 saturate-50",
      )}
      style={{
        gridColumn: `${place.col + 1} / span ${place.size}`,
        gridRow: `${place.row + 1} / span ${place.size}`,
        animationDelay: `${Math.min(index, 16) * 25}ms`,
      }}
    >
      <Cover
        tile={tile}
        parentCover={parentCover}
        hovered={hovered}
        className="transition-transform duration-700 ease-out group-hover:scale-[1.06]"
      />
      <span className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/35 to-black/5" />

      {/* The whole tile opens it. */}
      <button
        type="button"
        data-tile-index={index}
        onClick={onClick}
        onFocus={() => onHover(tile.key)}
        onBlur={() => onHover(null)}
        title={`${tile.name}\n${videoLabel(tile.counts.files)} · ${formatBytes(tile.counts.bytes)}`}
        aria-label={`${tile.kind === "folder" ? "Open " : ""}${tile.name}: ${formatBytes(tile.counts.bytes)}, ${videoLabel(tile.counts.files)}`}
        className="absolute inset-0 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
      />

      {/* What's worth knowing at a glance. */}
      <span className="pointer-events-none absolute left-3 top-3 flex flex-wrap items-center gap-1.5 text-[10px] tabular-nums">
        {pinned && (
          <span className="grid size-5 place-items-center rounded-full bg-primary text-primary-foreground">
            <Pin className="size-3" />
          </span>
        )}
        {folder && folder.newFiles > 0 && (
          <span className="rounded-full bg-primary px-2 py-0.5 font-semibold text-primary-foreground">
            {folder.newFiles} new
          </span>
        )}
        {folder && folder.folders.length > 0 && (
          <span className="rounded-full bg-black/40 px-2 py-0.5 text-white/85 backdrop-blur">
            {folder.folders.length} {folder.folders.length === 1 ? "folder" : "folders"}
          </span>
        )}
        {folder && folder.duplicates > 0 && (
          <span
            className="flex items-center gap-1 rounded-full bg-amber-500/85 px-2 py-0.5 font-medium text-black"
            title="Videos here share a file name with videos elsewhere"
          >
            <Copy className="size-2.5" /> {folder.duplicates}
          </span>
        )}
      </span>

      {/* On hover: play it through, shuffle, pick up where you left off, pin. */}
      {folder && folder.files > 0 ? (
        <span className="absolute right-2.5 top-2.5 flex items-center gap-1 opacity-0 transition-opacity duration-200 group-focus-within:opacity-100 group-hover:opacity-100">
          <TileAction
            label="Play all"
            busy={busy === `${folder.path}\u0000all`}
            onClick={() => onPlay(folder.path, "all")}
          >
            <Play className="size-3.5 fill-current" />
          </TileAction>
          <TileAction
            label="Shuffle"
            busy={busy === `${folder.path}\u0000shuffle`}
            onClick={() => onPlay(folder.path, "shuffle")}
          >
            <Shuffle className="size-3.5" />
          </TileAction>
          {unwatched > 0 && (
            <TileAction
              label={`Resume · ${unwatched.toLocaleString()} unwatched`}
              busy={busy === `${folder.path}\u0000resume`}
              onClick={() => onPlay(folder.path, "resume")}
            >
              <StepForward className="size-3.5" />
            </TileAction>
          )}
          <TileAction label={pinned ? "Unpin" : "Pin to the front"} active={pinned} onClick={() => onTogglePin(folder)}>
            {pinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
          </TileAction>
        </span>
      ) : (
        <span className="pointer-events-none absolute right-3 top-3 flex items-center gap-1 rounded-full bg-black/45 px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] opacity-0 backdrop-blur transition-opacity duration-200 group-hover:opacity-100">
          {tile.kind === "loose" ? (
            <>
              <ListVideo className="size-3" /> Files
            </>
          ) : (
            <>
              Open <ArrowUpRight className="size-3" />
            </>
          )}
        </span>
      )}

      <span
        className={cn(
          "pointer-events-none absolute inset-x-0 bottom-0 flex flex-col gap-1.5",
          size >= 3 ? "p-5" : "p-4",
        )}
      >
        <span
          className={cn(
            "sensitive line-clamp-2 font-bold leading-tight tracking-tight [text-shadow:0_2px_12px_rgba(0,0,0,0.5)]",
            size >= 3 ? "text-xl" : "text-base",
          )}
        >
          {tile.name}
        </span>
        <span className="flex items-baseline justify-between gap-2 text-xs tabular-nums text-white/70">
          <span>
            <span className="font-semibold text-white">{value}</span> · {videoLabel(tile.counts.files)}
          </span>
        </span>
      </span>

      {/* How much of it you've watched, as a hairline along the very bottom. */}
      {watched > 0 && (
        <span className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] bg-white/10">
          <span className="block h-full bg-white/80" style={{ width: `${watched * 100}%` }} />
        </span>
      )}
    </div>
  );
}

function TileAction({
  label,
  busy = false,
  active = false,
  onClick,
  children,
}: {
  label: string;
  busy?: boolean;
  active?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      className={cn(
        "grid size-8 place-items-center rounded-full backdrop-blur-md transition-[background-color,transform] hover:scale-105",
        active ? "bg-primary text-primary-foreground" : "bg-black/55 text-white hover:bg-black/75",
      )}
    >
      {busy ? <Loader2 className="size-3.5 animate-spin" /> : children}
    </button>
  );
}
