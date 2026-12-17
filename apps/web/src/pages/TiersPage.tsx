// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronUp, Search } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { PageBody } from "@/components/PageBody";
import { YouTabs } from "@/components/YouTabs";
import { PerformerAvatar } from "@/components/PerformerAvatar";
import { performerPortraitUrl } from "@/lib/performerApi";
import { thumbnailUrl } from "@/lib/mediaItemApi";
import { qk } from "@/lib/queryKeys";
import { useToast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import {
  boardPayload,
  moveEntry,
  TIERS,
  type TierBoard,
  type TierEntry,
  type TierKind,
  type TierPlace,
  fetchBoard,
} from "@/lib/tiers";

/** Saved this long after the last change, so a run of drags is one request. */
const SAVE_DELAY_MS = 400;

async function saveBoard(kind: TierKind, board: TierBoard): Promise<void> {
  const res = await fetch(`/api/tiers/${kind}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tiers: boardPayload(board) }),
  });
  if (!res.ok) throw new Error(`Failed to save: ${res.status}`);
}

/**
 * A personal tier list: drag performers or videos into S to D.
 *
 * Drag with a mouse; on a phone, tap a tile to pick it up and tap a row to
 * put it down. Saved as you go — the whole board at once, a moment after
 * the last move.
 */
export function TiersPage() {
  const [kind, setKind] = useState<TierKind>("performer");
  // The same board the view below loads, read here for the count and for
  // the picture behind the page.
  const { data } = useQuery({ queryKey: qk.tiers(kind), queryFn: () => fetchBoard(kind) });
  const ranked = data ? TIERS.reduce((sum, tier) => sum + data.rows[tier].length, 0) : 0;
  const total = ranked + (data?.pool.length ?? 0);
  const top = data?.rows.S[0] ?? null;
  const noun = kind === "performer" ? "performers" : "videos";

  return (
    <AppShell title="Tier list" ownHeading actions={<YouTabs />}>
      <div className="relative isolate">
        {top && <Backdrop kind={kind} entry={top} />}
        <PageBody className="space-y-10 md:pt-[calc(60px+1rem)]">
          <header className="space-y-5">
            <div className="space-y-3">
              <p className="text-xs font-semibold uppercase tracking-[0.3em] text-primary">Tier list</p>
              <h1 className="text-5xl font-black leading-[0.9] tracking-tighter md:text-7xl">Rank your obsessions</h1>
              <p className="text-sm text-muted-foreground md:text-base">
                {data ? (
                  <>
                    Ranked <span className="font-semibold tabular-nums text-foreground">{ranked}</span> of{" "}
                    <span className="tabular-nums">{total}</span> {noun}. Drag, or tap a tile then tap a row.
                  </>
                ) : (
                  "Who owns you most? Drag, or tap a tile then tap a row."
                )}
              </p>
            </div>
            <div role="tablist" className="flex w-fit gap-6 text-sm">
              {(["performer", "video"] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  role="tab"
                  aria-selected={kind === option}
                  onClick={() => setKind(option)}
                  className={cn(
                    "relative pb-2 text-xs font-semibold uppercase tracking-[0.3em] transition-colors",
                    kind === option ? "text-primary" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {option === "performer" ? "Performers" : "Videos"}
                  {kind === option && (
                    <span className="absolute inset-x-0 bottom-0 h-px bg-gradient-to-r from-transparent via-primary to-transparent" />
                  )}
                </button>
              ))}
            </div>
          </header>
          {/* Keyed so switching tabs starts from that board's saved state. */}
          <TierBoardView key={kind} kind={kind} />
        </PageBody>
      </div>
    </AppShell>
  );
}

/**
 * Your number one, blurred right out and darkened, filling the top of the
 * page behind the header and the podium, and fading into the page below.
 */
function Backdrop({ kind, entry }: { kind: TierKind; entry: TierEntry }) {
  const src =
    kind === "performer"
      ? performerPortraitUrl({
          id: entry.id,
          hasImage: entry.hasImage ?? false,
          hasBanner: entry.hasBanner ?? false,
          representativeItemId: entry.representativeItemId ?? null,
        })
      : thumbnailUrl(entry, "large");
  if (!src) return null;
  return (
    <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[85vh] overflow-hidden">
      <img
        key={src}
        src={src}
        alt=""
        className="sensitive animate-fade-in size-full scale-125 object-cover opacity-40 blur-3xl"
      />
      <div className="absolute inset-0 bg-gradient-to-b from-background/40 via-background/60 to-background" />
    </div>
  );
}

function TierBoardView({ kind }: { kind: TierKind }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { data, isLoading, refetch } = useQuery({
    queryKey: qk.tiers(kind),
    queryFn: () => fetchBoard(kind),
  });
  // Local edits, once there are any; until then the server's board shows.
  const [edited, setBoard] = useState<TierBoard | null>(null);
  const board = edited ?? data ?? null;
  const [selected, setSelected] = useState<number | null>(null);
  const [dragging, setDragging] = useState<number | null>(null);
  const [filter, setFilter] = useState("");
  const shownAt = useRef(performance.now());
  // The Unranked drawer starts open, so there is something to drag from.
  const [drawerOpen, setDrawerOpen] = useState(true);
  const saveTimer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(saveTimer.current), []);

  function place(id: number, to: TierPlace, beforeId?: number) {
    if (!board) return;
    const next = moveEntry(board, id, to, beforeId);
    if (next === board) return;
    setBoard(next);
    setSelected(null);
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      saveBoard(kind, next)
        .then(() => queryClient.setQueryData(qk.tiers(kind), next))
        .catch((error: unknown) => {
          toast({
            title: "Couldn’t save the tier list",
            description: error instanceof Error ? error.message : undefined,
            variant: "error",
          });
          setBoard(null);
          void refetch();
        });
    }, SAVE_DELAY_MS);
  }

  /** Pool additions from the video search: they join the pool, unranked. */
  function addToPool(entry: TierEntry) {
    setBoard((previous) => {
      const current = previous ?? data ?? null;
      return current && !current.pool.some((e) => e.id === entry.id) && !TIERS.some((t) => current.rows[t].some((e) => e.id === entry.id))
        ? { ...current, pool: [entry, ...current.pool] }
        : current;
    });
  }

  if (isLoading || !board) return <div className="skeleton h-80 rounded-lg" />;

  const needle = filter.trim().toLowerCase();
  const pool = needle
    ? board.pool.filter((entry) => (entry.name ?? entry.title ?? "").toLowerCase().includes(needle))
    : board.pool;

  function dropProps(to: TierPlace, beforeId?: number) {
    return {
      onDragOver: (event: React.DragEvent) => {
        if (dragging !== null) event.preventDefault();
      },
      onDrop: (event: React.DragEvent) => {
        event.preventDefault();
        event.stopPropagation();
        if (dragging !== null) place(dragging, to, beforeId);
        setDragging(null);
      },
    };
  }

  function tile(entry: TierEntry, where: TierPlace, large = false, index = 0) {
    // Tiles fade up one after another as the board first appears; one
    // moved later just appears.
    const intro = performance.now() - shownAt.current < 1000;
    return (
      <Tile
        key={entry.id}
        large={large}
        tint={where === "pool" ? undefined : TIER_GLOW[where]}
        delay={intro ? Math.min(index, 14) * 35 : 0}
        kind={kind}
        entry={entry}
        selected={selected === entry.id}
        dragging={dragging === entry.id}
        onDragStart={() => setDragging(entry.id)}
        onDragEnd={() => setDragging(null)}
        onClick={() => {
          // With something picked up, a tap on another tile places it there.
          if (selected !== null && selected !== entry.id) place(selected, where, entry.id);
          else setSelected(selected === entry.id ? null : entry.id);
        }}
        dropProps={dropProps(where, entry.id)}
      />
    );
  }

  const lit = selected !== null || dragging !== null;
  const podium = board.rows.S;

  return (
    <div className="space-y-12 pb-24">
      {/* The podium: S tier on a stage of its own. */}
      <section
        {...dropProps("S")}
        onClick={() => selected !== null && place(selected, "S")}
        className={cn("relative isolate space-y-8 pt-4 text-center", selected !== null && "cursor-pointer")}
      >
        <span
          aria-hidden
          className={cn(
            "pointer-events-none absolute inset-x-0 bottom-0 -z-10 h-3/4 transition-opacity duration-300",
            lit ? "opacity-100" : "opacity-70",
          )}
          style={{
            background: `radial-gradient(ellipse 60% 70% at 50% 100%, rgb(${TIER_GLOW.S} / 0.28), transparent 70%)`,
          }}
        />
        <div className="space-y-2">
          <p className="flex items-center justify-center gap-3 text-xs font-semibold uppercase tracking-[0.35em] text-primary">
            <span className="h-px w-8 bg-primary/60" />
            Top tier
            <span className="h-px w-8 bg-primary/60" />
          </p>
          <h2
            className="text-7xl font-black leading-none text-transparent md:text-9xl"
            style={{
              WebkitTextStroke: `2px rgb(${TIER_GLOW.S})`,
              filter: `drop-shadow(0 0 28px rgb(${TIER_GLOW.S} / 0.5))`,
            }}
          >
            S
          </h2>
        </div>
        <div className="flex min-h-40 flex-wrap items-end justify-center gap-6 px-4 md:gap-10">
          {podium.map((entry, index) => tile(entry, "S", true, index))}
          {podium.length === 0 && (
            <p className="self-center text-sm text-muted-foreground">
              {selected !== null ? "Tap to crown it" : "Drag your very best up here"}
            </p>
          )}
        </div>
        {/* The stage itself. */}
        <div
          aria-hidden
          className="mx-auto h-px max-w-3xl"
          style={{ background: `linear-gradient(90deg, transparent, rgb(${TIER_GLOW.S} / 0.8), transparent)` }}
        />
      </section>

      {/* A to D, as compact rows. */}
      <div className="space-y-2">
        {TIERS.filter((tier) => tier !== "S").map((tier) => {
          const count = board.rows[tier].length;
          return (
            <div
              key={tier}
              {...dropProps(tier)}
              onClick={() => selected !== null && place(selected, tier)}
              className={cn(
                "group/row relative flex min-h-28 items-center gap-4 overflow-hidden rounded-2xl py-2 pl-2 pr-3 md:gap-8 md:pl-4",
                selected !== null && "cursor-pointer",
              )}
            >
              <span
                aria-hidden
                className={cn(
                  "pointer-events-none absolute inset-0 transition-opacity duration-300",
                  lit ? "opacity-100" : "opacity-50 group-hover/row:opacity-90",
                )}
                style={{
                  background: `linear-gradient(90deg, rgb(${TIER_GLOW[tier]} / 0.2) 0%, rgb(${TIER_GLOW[tier]} / 0.05) 35%, transparent 75%)`,
                }}
              />
              <div className="relative flex w-14 shrink-0 flex-col items-center gap-1 md:w-20">
                <span
                  className="text-5xl font-black leading-none text-transparent md:text-6xl"
                  style={{ WebkitTextStroke: `2px rgb(${TIER_GLOW[tier]})` }}
                >
                  {tier}
                </span>
                <span className="text-[10px] font-semibold tabular-nums tracking-[0.25em] text-muted-foreground">
                  {count}
                </span>
              </div>
              <div className="relative flex min-h-20 flex-1 flex-wrap content-center items-start gap-3">
                {board.rows[tier].map((entry, index) => tile(entry, tier, false, index))}
                {count === 0 && (
                  <span className="text-sm text-muted-foreground/60">
                    {selected !== null ? "Tap to place it here" : "Drag here"}
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Unranked: a drawer along the bottom of the screen, pulled up to pick
          from. Dropping on it, open or closed, unranks a tile. */}
      <section
        {...dropProps("pool")}
        onClick={() => selected !== null && place(selected, "pool")}
        className="fixed inset-x-0 bottom-0 z-30 border-t border-foreground/10 bg-background/90 shadow-[0_-20px_60px_-20px_rgba(0,0,0,0.8)] backdrop-blur-xl"
      >
        <div className="mx-auto max-w-7xl px-4 md:px-8">
          <div className="flex items-center gap-4 py-3">
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                setDrawerOpen((open) => !open);
              }}
              aria-expanded={drawerOpen}
              className="flex items-center gap-3 text-xs font-semibold uppercase tracking-[0.35em] text-primary"
            >
              <ChevronUp className={cn("size-4 transition-transform duration-300", drawerOpen && "rotate-180")} />
              Unranked
              <span className="tabular-nums text-muted-foreground">{board.pool.length}</span>
            </button>
            {drawerOpen && (
              <label className="ml-auto flex w-full max-w-72 items-center gap-2 border-b border-foreground/15 pb-1 transition-colors focus-within:border-primary">
                <Search className="size-4 text-muted-foreground" />
                <input
                  value={filter}
                  onChange={(event) => setFilter(event.target.value)}
                  onClick={(event) => event.stopPropagation()}
                  placeholder={kind === "performer" ? "Filter performers…" : "Filter, or search the library…"}
                  className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
                />
              </label>
            )}
            {!drawerOpen && (
              <p className="ml-auto hidden text-xs text-muted-foreground sm:block">
                Drop a tile here to unrank it
              </p>
            )}
          </div>
          <div
            className={cn(
              "overflow-y-auto transition-[max-height] duration-300 ease-out",
              drawerOpen ? "max-h-[40vh] pb-4" : "max-h-0",
            )}
          >
            <p className="pb-3 text-xs text-muted-foreground">
              {kind === "performer"
                ? "Everyone with a video, favourites first. Drop a tile here to unrank it."
                : "Videos you've watched, favourited or rated. Drop a tile here to unrank it."}
            </p>
            <div className="flex flex-wrap gap-3">{pool.map((entry) => tile(entry, "pool"))}</div>
            {kind === "video" && needle.length >= 2 && <VideoSearch query={needle} board={board} onAdd={addToPool} />}
          </div>
        </div>
      </section>
    </div>
  );
}

/** Each tier's colour as RGB channels, for its letter and the glow behind its row. */
const TIER_GLOW: Record<(typeof TIERS)[number], string> = {
  S: "244 63 94",
  A: "249 115 22",
  B: "251 191 36",
  C: "163 230 53",
  D: "56 189 248",
};

function Tile({
  large = false,
  tint,
  delay = 0,
  kind,
  entry,
  selected,
  dragging,
  onDragStart,
  onDragEnd,
  onClick,
  dropProps,
}: {
  /** On the podium: much bigger. */
  large?: boolean;
  /** Its tier's colour as RGB channels, for a thin ring round the picture. */
  tint?: string;
  /** How long to wait before fading up, in ms. */
  delay?: number;
  kind: TierKind;
  entry: TierEntry;
  selected: boolean;
  dragging: boolean;
  onDragStart: () => void;
  onDragEnd: () => void;
  onClick: () => void;
  dropProps: { onDragOver: (event: React.DragEvent) => void; onDrop: (event: React.DragEvent) => void };
}) {
  const label = entry.name ?? entry.title ?? "";
  return (
    <button
      type="button"
      draggable
      onDragStart={(event) => {
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", label);
        onDragStart();
      }}
      onDragEnd={onDragEnd}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      {...dropProps}
      title={label}
      aria-pressed={selected}
      style={{ animationDelay: `${delay}ms` }}
      className={cn(
        "group/tile animate-fade-up flex cursor-grab flex-col items-center gap-1.5 rounded-xl p-1 outline-none transition-all duration-200 active:cursor-grabbing focus-visible:ring-2 focus-visible:ring-primary hover:-translate-y-0.5",
        kind === "performer" ? (large ? "w-40 md:w-44" : "w-24") : large ? "w-72 md:w-80" : "w-44",
        selected && "-translate-y-1 bg-foreground/[0.06] ring-2 ring-primary",
        dragging && "opacity-30",
      )}
    >
      {kind === "performer" ? (
        <span
          className="pointer-events-none block rounded-full"
          style={!large && tint ? { boxShadow: `0 0 0 2px rgb(${tint} / 0.75), 0 0 18px -4px rgb(${tint} / 0.6)` } : undefined}
        >
        <PerformerAvatar
          name={label}
          src={performerPortraitUrl({
            id: entry.id,
            hasImage: entry.hasImage ?? false,
            hasBanner: entry.hasBanner ?? false,
            representativeItemId: entry.representativeItemId ?? null,
          })}
          className={cn(
            "pointer-events-none ring-1 transition",
            large
              ? "size-36 shadow-[0_0_50px_-10px_rgb(244_63_94/0.7)] ring-2 ring-rose-500/60 md:size-40"
              : cn("size-20", tint ? "ring-0" : "ring-foreground/10 group-hover/tile:ring-foreground/30"),
          )}
        />
        </span>
      ) : (
        <img
          src={thumbnailUrl(entry)}
          alt=""
          draggable={false}
          className={cn(
            "sensitive pointer-events-none aspect-video w-full rounded-lg object-cover transition",
            large
              ? "shadow-[0_0_50px_-10px_rgb(244_63_94/0.7)] ring-2 ring-rose-500/60"
              : tint
                ? "ring-0"
                : "ring-1 ring-foreground/10 group-hover/tile:ring-foreground/30",
          )}
          style={!large && tint ? { boxShadow: `0 0 0 2px rgb(${tint} / 0.75), 0 0 18px -4px rgb(${tint} / 0.6)` } : undefined}
        />
      )}
      <span
        className={cn(
          "sensitive w-full truncate text-center font-medium leading-tight text-foreground/85",
          large ? "text-sm font-bold md:text-base" : "text-xs",
        )}
      >
        {label}
      </span>
    </button>
  );
}

/** Library search for videos not yet in the pool, added to it with a click. */
function VideoSearch({
  query,
  board,
  onAdd,
}: {
  query: string;
  board: TierBoard;
  onAdd: (entry: TierEntry) => void;
}) {
  const [debounced, setDebounced] = useState(query);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(query), 250);
    return () => window.clearTimeout(timer);
  }, [query]);
  const { data } = useQuery({
    queryKey: qk.tierSearch(debounced),
    queryFn: async () => {
      const res = await fetch(`/api/media-items?${new URLSearchParams({ type: "video", q: debounced })}`);
      if (!res.ok) throw new Error(`Search failed: ${res.status}`);
      return ((await res.json()) as { items: TierEntry[] }).items;
    },
  });
  const onBoard = new Set([...board.pool, ...TIERS.flatMap((tier) => board.rows[tier])].map((entry) => entry.id));
  const hits = (data ?? []).filter((entry) => !onBoard.has(entry.id)).slice(0, 12);
  if (hits.length === 0) return null;
  return (
    <div className="space-y-3 pt-2">
      <p className="text-xs font-semibold uppercase tracking-[0.25em] text-muted-foreground">From the library · click to add</p>
      <div className="flex flex-wrap gap-3">
        {hits.map((entry) => (
          <button
            key={entry.id}
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onAdd({
                id: entry.id,
                title: entry.title,
                thumbnailFile: entry.thumbnailFile,
                durationSeconds: entry.durationSeconds,
              });
            }}
            title={entry.title}
            className="w-44 rounded-xl p-1 text-left opacity-75 transition-opacity hover:opacity-100"
          >
            <img src={thumbnailUrl(entry)} alt="" className="sensitive aspect-video w-full rounded-lg object-cover" />
            <span className="sensitive block truncate text-[11px]">{entry.title}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
