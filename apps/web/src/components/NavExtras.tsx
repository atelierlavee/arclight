// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Eye, EyeOff, ListVideo, Loader2, Pause, Play, Trash2, X } from "lucide-react";
import { useAppActions } from "./appActions";
import { DISCREET_SHORTCUT } from "@/lib/appearance";
import { openWatchPage } from "@/lib/appEvents";
import { thumbnailUrl } from "@/lib/mediaItemApi";
import { useIsOwner } from "@/lib/profile";
import { useQueue } from "@/lib/queue";
import { qk } from "@/lib/queryKeys";
import { readyActive, readyPercent, readyStepLine, type Ready } from "@/lib/ready";
import { fetchLatestScanJob, invalidateAfterScan, scanShare, type ScanJob } from "@/lib/scanApi";
import { cn, formatDuration } from "@/lib/utils";

/* ── Scan progress ────────────────────────────────────────────────────── */

/** How often to look for a scan: often while one runs, now and then otherwise. */
const SCAN_POLL_RUNNING = 1500;
const SCAN_POLL_IDLE = 15_000;
const SCAN_POLL_ARTWORK = 5000;

/**
 * The scan in flight, wherever it was started: the owner's, and quiet when
 * none is running. Refreshes the library once it ends, so pages behind it
 * catch up without a reload.
 */
function useLatestScan() {
  const isOwner = useIsOwner();
  return useQuery({
    queryKey: qk.scanLatest,
    queryFn: fetchLatestScanJob,
    enabled: isOwner,
    refetchInterval: (query) => {
      const data = query.state.data;
      if (data?.job?.status === "running") return SCAN_POLL_RUNNING;
      return data?.artworkPending || readyActive(data?.ready) ? SCAN_POLL_ARTWORK : SCAN_POLL_IDLE;
    },
  }).data;
}

function useRunningScan(refreshWhenDone = false): ScanJob | null {
  const queryClient = useQueryClient();
  const data = useLatestScan();
  const job = data?.job ?? null;
  const running = job?.status === "running" ? job : null;
  // When one we saw running stops, everything it may have changed is stale.
  const watched = useRef<number | null>(null);
  useEffect(() => {
    if (!refreshWhenDone) return;
    if (running) watched.current = running.id;
    else if (watched.current !== null && job?.id === watched.current) {
      watched.current = null;
      invalidateAfterScan(queryClient);
    }
  }, [refreshWhenDone, running, job, queryClient]);
  return running;
}

/** In the bar's actions while a scan runs: how far it's got. */
export function ScanPill() {
  const job = useRunningScan();
  const latest = useLatestScan();
  const artworkPending = latest?.artworkPending ?? 0;
  if (!job) {
    if (artworkPending > 0) return <ArtworkPill pending={artworkPending} />;
    return readyActive(latest?.ready) ? <ReadyPill ready={latest.ready} /> : null;
  }
  const share = scanShare(job);
  const label =
    share === null
      ? `Scanning · ${job.filesScanned.toLocaleString()} files`
      : `Scanning · ${job.filesScanned.toLocaleString()} of ${job.filesTotal!.toLocaleString()}`;
  return (
    <span
      title={label}
      aria-live="polite"
      className="animate-fade-in flex h-9 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium text-primary"
    >
      <Loader2 className="size-3.5 animate-spin" />
      <span className="hidden tabular-nums lg:inline">
        {share === null ? "Scanning" : `${Math.round(share * 100)}%`}
      </span>
      <span className="sr-only">{label}</span>
    </span>
  );
}

/** After a scan: posters and previews still being built in the background. */
function ArtworkPill({ pending }: { pending: number }) {
  const label = `Building previews · ${pending.toLocaleString()} left`;
  return (
    <span
      title={label}
      className="animate-fade-in flex h-9 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium text-muted-foreground"
    >
      <Loader2 className="size-3.5 animate-spin" />
      <span className="hidden tabular-nums lg:inline">{`Previews · ${pending.toLocaleString()} left`}</span>
      <span className="sr-only">{label}</span>
    </span>
  );
}

/**
 * While the server reads the videos themselves (lib/ready.ts), which can go
 * on for hours: how far it's got, on every page, with the details a click
 * away. Still there while it's paused, so it never looks finished early.
 */
function ReadyPill({ ready }: { ready: Ready }) {
  const percent = readyPercent(ready);
  const label = [
    `Getting your library ready · ${percent}%`,
    ready.paused ? `paused while ${ready.paused}` : readyStepLine(ready),
  ]
    .filter(Boolean)
    .join(" · ");
  const Icon = ready.paused ? Pause : Loader2;
  return (
    <Link
      to="/settings"
      search={{ tab: "library" }}
      title={label}
      aria-label={label}
      className="animate-fade-in flex h-9 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
    >
      <Icon className={cn("size-3.5", !ready.paused && "animate-spin")} />
      <span className="tabular-nums">
        <span className="hidden lg:inline">Getting ready · </span>
        {percent}%
      </span>
    </Link>
  );
}

/** Along the bar's bottom edge while a scan runs: a line that fills as it goes. */
export function ScanLine() {
  // The one of the two that refreshes the library afterwards, so it happens once.
  const job = useRunningScan(true);
  if (!job) return null;
  const share = scanShare(job);
  return (
    <span aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 overflow-hidden bg-primary/15">
      {share === null ? (
        // No total yet: a sweep, rather than a bar that claims to know.
        <span className="scan-sweep absolute inset-y-0 w-1/3 bg-primary" />
      ) : (
        <span
          className="block h-full bg-primary transition-[width] duration-700 ease-out"
          style={{ width: `${share * 100}%` }}
        />
      )}
    </span>
  );
}

/* ── Discreet mode ────────────────────────────────────────────────────── */

/**
 * Discreet mode in one click. On is instant; off asks for the privacy
 * password, the same check as the shortcut. Lit while it's on, so it's plain
 * at a glance that the blur is deliberate.
 */
export function DiscreetToggle({ onlyWhenOn = false }: { onlyWhenOn?: boolean }) {
  const actions = useAppActions();
  const on = actions.discreet;
  if (onlyWhenOn && !on) return null;
  const label = `${on ? "Discreet mode is on — turn off" : "Discreet mode"} (${DISCREET_SHORTCUT})`;
  return (
    <button
      type="button"
      onClick={actions.toggleDiscreet}
      aria-pressed={on}
      aria-label={label}
      title={label}
      className={cn(
        "flex size-9 items-center justify-center rounded-full ring-1 transition-colors",
        on
          ? "bg-primary text-primary-foreground ring-primary"
          : "bg-secondary text-muted-foreground ring-border hover:bg-accent hover:text-foreground",
      )}
    >
      {on ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
    </button>
  );
}

/* ── The queue ────────────────────────────────────────────────────────── */

/**
 * What's queued to play next, when anything is: a count, and a list that
 * plays any of it now, drops one, or clears the lot.
 */
export function QueueButton() {
  const { items, remove, clear } = useQueue();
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
  if (items.length === 0) return null;

  const total = items.reduce((sum, item) => sum + (item.durationSeconds ?? 0), 0);
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`Up next: ${items.length} queued`}
        title="Up next"
        onClick={() => setOpen((o) => !o)}
        className={cn(
          "relative flex size-9 items-center justify-center rounded-full ring-1 ring-border transition-colors",
          open
            ? "bg-accent text-foreground"
            : "bg-secondary text-muted-foreground hover:bg-accent hover:text-foreground",
        )}
      >
        <ListVideo className="size-4" />
        <span className="absolute -right-1 -top-1 grid h-4 min-w-4 place-items-center rounded-full bg-primary px-1 text-[10px] font-semibold tabular-nums text-primary-foreground">
          {items.length > 99 ? "99+" : items.length}
        </span>
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="Up next"
          className="animate-fade-in absolute right-0 top-full z-40 mt-2 w-80 overflow-hidden rounded-xl border border-border bg-popover text-sm shadow-xl"
        >
          <div className="flex items-baseline justify-between gap-3 border-b border-border px-4 py-3">
            <p className="font-semibold">
              Up next <span className="font-normal tabular-nums text-muted-foreground">{items.length}</span>
            </p>
            <div className="flex items-center gap-3 text-xs text-muted-foreground">
              {total > 0 && <span className="tabular-nums">{formatDuration(total)}</span>}
              <button
                type="button"
                onClick={() => {
                  clear();
                  setOpen(false);
                }}
                className="flex items-center gap-1 transition-colors hover:text-foreground"
              >
                <Trash2 className="size-3.5" /> Clear
              </button>
            </div>
          </div>
          <ol className="max-h-96 overflow-y-auto p-1">
            {items.map((item, index) => (
              <li key={item.id} className="group/row flex items-center gap-3 rounded-lg p-2 hover:bg-accent">
                <span className="w-4 shrink-0 text-right text-xs tabular-nums text-muted-foreground">{index + 1}</span>
                <button
                  type="button"
                  onClick={() => {
                    remove(item.id);
                    setOpen(false);
                    openWatchPage(item.id);
                  }}
                  className="flex min-w-0 flex-1 items-center gap-3 text-left"
                  title="Play now"
                >
                  <span className="relative aspect-video w-20 shrink-0 overflow-hidden rounded bg-muted">
                    <img src={thumbnailUrl(item, "small")} alt="" loading="lazy" className="size-full object-cover" />
                    <span className="absolute inset-0 grid place-items-center bg-black/40 opacity-0 transition-opacity group-hover/row:opacity-100">
                      <Play className="size-4 fill-white text-white" />
                    </span>
                  </span>
                  <span className="min-w-0">
                    <span className="sensitive line-clamp-2 leading-snug">{item.title}</span>
                    {item.durationSeconds ? (
                      <span className="text-xs tabular-nums text-muted-foreground">
                        {formatDuration(item.durationSeconds)}
                      </span>
                    ) : null}
                  </span>
                </button>
                <button
                  type="button"
                  aria-label={`Remove ${item.title} from the queue`}
                  onClick={() => remove(item.id)}
                  className="grid size-7 shrink-0 place-items-center rounded-full text-muted-foreground opacity-0 transition-opacity hover:bg-background hover:text-foreground focus-visible:opacity-100 group-hover/row:opacity-100"
                >
                  <X className="size-3.5" />
                </button>
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}
