// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ArrowRight, Search, X } from "lucide-react";
import { currentSyncReview, subscribeSyncReview, type PlannedRename } from "@/lib/syncApi";
import { thumbnailUrl } from "@/lib/mediaItemApi";
import { cn } from "@/lib/utils";
import { useFocusTrap } from "@/lib/useFocusTrap";
import { Portal } from "./Portal";

/**
 * The review Sync shows before it renames anything on disk: every approved
 * video whose file name differs from the one the app gives it, old name over
 * new. Each can be kept as it is instead; a kept name isn't offered again
 * until that video's title, studio, date or cast change.
 *
 * Mounted once in the shell, so a Sync started from the command palette
 * (which closes as the command runs) can still ask.
 */
export function SyncReviewHost() {
  const review = useSyncExternalStore(subscribeSyncReview, currentSyncReview, () => null);
  if (!review) return null;
  return <SyncReview key={review.plan.renames.map((r) => r.fileId).join(",")} review={review} />;
}

function SyncReview({ review }: { review: NonNullable<ReturnType<typeof currentSyncReview>> }) {
  const { plan, resolve } = review;
  const [kept, setKept] = useState<Set<number>>(() => new Set());
  const ref = useRef<HTMLDivElement>(null);
  useFocusTrap(ref, true);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.stopPropagation();
        resolve(null);
      }
    }
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [resolve]);

  const renaming = plan.renames.length - kept.size;
  const failedBefore = useMemo(() => plan.renames.filter((r) => r.error).length, [plan.renames]);

  const toggle = (fileId: number) =>
    setKept((prev) => {
      const next = new Set(prev);
      if (next.has(fileId)) next.delete(fileId);
      else next.add(fileId);
      return next;
    });

  const confirm = () =>
    resolve({
      renameIds: plan.renames.filter((r) => !kept.has(r.fileId)).map((r) => r.fileId),
      keepIds: [...kept],
    });

  return (
    <Portal>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby="sync-review-title"
        className="fixed inset-0 z-50 flex flex-col bg-background/95 backdrop-blur-xl"
      >
        <header className="flex items-start justify-between gap-6 px-6 pb-6 pt-10 sm:px-12">
          <div>
            <p className="text-xs uppercase tracking-[0.25em] text-muted-foreground">Sync library</p>
            <h2 id="sync-review-title" className="mt-3 text-4xl font-semibold tracking-tight sm:text-6xl">
              {renaming.toLocaleString()} {renaming === 1 ? "file" : "files"} to rename
            </h2>
            <p className="mt-3 max-w-2xl text-sm text-muted-foreground sm:text-base">
              These names on disk don’t match the app. Renamed in the folder they’re already in, with their
              subtitles. Keep any you’d rather leave alone.
              {plan.offline > 0 &&
                ` ${plan.offline.toLocaleString()} more wait for a drive that isn’t connected.`}
              {failedBefore > 0 && ` ${failedBefore.toLocaleString()} failed last time.`}
            </p>
          </div>
          <button
            type="button"
            onClick={() => resolve(null)}
            aria-label="Cancel sync"
            className="rounded-full p-2 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <X className="size-6" />
          </button>
        </header>

        <ol className="flex-1 divide-y divide-border/40 overflow-y-auto px-6 sm:px-12">
          {plan.renames.map((row) => {
            const keep = kept.has(row.fileId);
            return (
              <li key={row.fileId} className="flex items-center gap-6 py-4">
                <div className={`min-w-0 flex-1 transition-opacity ${keep ? "opacity-40" : ""}`}>
                  <p className="truncate text-sm text-muted-foreground line-through decoration-muted-foreground/40">
                    {row.from}
                  </p>
                  <p className="mt-1 flex items-center gap-2 truncate text-base font-medium sm:text-lg">
                    <ArrowRight className="size-4 shrink-0 text-muted-foreground" />
                    <span className="truncate">{keep ? row.from : row.to}</span>
                  </p>
                  {row.error && <p className="mt-1 text-xs text-destructive">{row.error}</p>}
                </div>
                <button
                  type="button"
                  onClick={() => toggle(row.fileId)}
                  aria-pressed={!keep}
                  className={`shrink-0 rounded-full px-4 py-1.5 text-sm transition-colors ${
                    keep
                      ? "text-muted-foreground hover:text-foreground"
                      : "bg-foreground text-background hover:bg-foreground/85"
                  }`}
                >
                  {keep ? "Keep" : "Rename"}
                </button>
              </li>
            );
          })}
        </ol>

        <footer className="flex flex-wrap items-center justify-between gap-4 border-t border-border/40 px-6 py-5 sm:px-12">
          <div className="flex gap-4 text-sm">
            <button
              type="button"
              onClick={() => setKept(new Set())}
              className="text-muted-foreground hover:text-foreground"
            >
              Rename all
            </button>
            <button
              type="button"
              onClick={() => setKept(new Set(plan.renames.map((r) => r.fileId)))}
              className="text-muted-foreground hover:text-foreground"
            >
              Keep all
            </button>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => resolve(null)}
              className="rounded-full px-5 py-2.5 text-sm text-muted-foreground hover:text-foreground"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={confirm}
              className="rounded-full bg-foreground px-6 py-2.5 text-sm font-medium text-background hover:bg-foreground/85"
            >
              {renaming > 0 ? `Rename ${renaming.toLocaleString()} & sync` : "Sync"}
            </button>
          </div>
        </footer>
      </div>
    </Portal>
  );
}

type ListRow = PlannedRename & { waiting: boolean };

/**
 * The renames Sync will make, to look at without starting one: each video's
 * poster and title, its name on disk now and the one it gets. Opened from
 * the line under Sync library. With the drive unplugged the list is still
 * known (both names and the posters come from the library), so it shows
 * what will happen once the drive is back.
 */
export function RenameListSheet({
  renames,
  waiting,
  onClose,
}: {
  renames: PlannedRename[];
  waiting: PlannedRename[];
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "ready" | "waiting">("all");
  useFocusTrap(ref, true);

  useEffect(() => {
    searchRef.current?.focus();
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    }
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose]);

  // A to Z by the video's title, the name you know it by; then by the new
  // file name, so two videos with one title keep a steady order.
  const all = useMemo<ListRow[]>(
    () =>
      [
        ...renames.map((row) => ({ ...row, waiting: false })),
        ...waiting.map((row) => ({ ...row, waiting: true })),
      ].sort(
        (a, b) =>
          a.title.localeCompare(b.title, undefined, { sensitivity: "base", numeric: true }) ||
          a.to.localeCompare(b.to, undefined, { sensitivity: "base", numeric: true }),
      ),
    [renames, waiting],
  );

  const needle = query.trim().toLocaleLowerCase();
  const shown = all.filter(
    (row) =>
      (filter === "all" || (filter === "waiting") === row.waiting) &&
      (!needle ||
        row.title.toLocaleLowerCase().includes(needle) ||
        row.from.toLocaleLowerCase().includes(needle) ||
        row.to.toLocaleLowerCase().includes(needle)),
  );
  const mixed = renames.length > 0 && waiting.length > 0;
  const offlineOnly = renames.length === 0 && waiting.length > 0;

  return (
    <Portal>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby="rename-list-title"
        className="fixed inset-0 z-50 flex flex-col bg-background"
      >
        <div className="mx-auto flex w-full max-w-6xl min-h-0 flex-1 flex-col px-6 sm:px-12">
          <header className="flex items-start justify-between gap-6 pb-8 pt-12">
            <div className="min-w-0">
              <p className="text-xs uppercase tracking-[0.3em] text-muted-foreground">On the next sync</p>
              <h2 id="rename-list-title" className="mt-3 text-5xl font-semibold tracking-tight sm:text-7xl">
                {all.length.toLocaleString()}{" "}
                <span className="text-muted-foreground">{all.length === 1 ? "rename" : "renames"}</span>
              </h2>
              <p className="mt-4 max-w-xl text-sm text-muted-foreground sm:text-base">
                {offlineOnly
                  ? "The drive isn't connected. Plug it in and press Sync library: you'll see these again and can keep any as they are."
                  : "Press Sync library to review and rename. Each file stays in its folder, and its subtitles follow it."}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="-mr-2 shrink-0 rounded-full p-2 text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground"
            >
              <X className="size-6" />
            </button>
          </header>

          <div className="flex flex-wrap items-center gap-3 pb-6">
            <label className="flex min-w-0 flex-1 items-center gap-3 rounded-full bg-foreground/[0.06] px-5 py-3 ring-1 ring-foreground/10 transition focus-within:bg-foreground/[0.09] focus-within:ring-foreground/25 sm:max-w-md">
              <Search aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              <input
                ref={searchRef}
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search titles and file names"
                aria-label="Search renames"
                className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
              />
            </label>
            {mixed && (
              <div role="radiogroup" aria-label="Show" className="flex gap-1 rounded-full bg-foreground/[0.06] p-1 text-sm">
                {(
                  [
                    ["all", `All ${all.length}`],
                    ["ready", `Ready ${renames.length}`],
                    ["waiting", `Waiting ${waiting.length}`],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={filter === value}
                    onClick={() => setFilter(value)}
                    className={cn(
                      "rounded-full px-4 py-2 transition-colors",
                      filter === value ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
            <span className="ml-auto text-xs uppercase tracking-[0.2em] text-muted-foreground">A–Z</span>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto pb-16">
            {shown.length === 0 ? (
              <p className="py-24 text-center text-lg text-muted-foreground">Nothing matches “{query.trim()}”.</p>
            ) : (
              <ol className="divide-y divide-foreground/[0.07]">
                {shown.map((row) => (
                  <li key={row.fileId} className="flex items-center gap-5 py-4 sm:gap-6">
                    <img
                      src={thumbnailUrl({ id: row.itemId, thumbnailFile: row.thumbnailFile }, "small")}
                      alt=""
                      loading="lazy"
                      className="aspect-video w-28 shrink-0 rounded-lg bg-foreground/[0.06] object-cover sm:w-40"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-3">
                        <p className="truncate text-base font-semibold sm:text-lg">{row.title}</p>
                        {row.waiting && (
                          <span className="flex shrink-0 items-center gap-1.5 text-xs text-amber-400">
                            <span aria-hidden className="size-1.5 rounded-full bg-amber-400" />
                            Waiting for drive
                          </span>
                        )}
                      </div>
                      <p className="mt-1.5 truncate text-sm text-muted-foreground/70 line-through decoration-muted-foreground/30" title={row.from}>
                        {row.from}
                      </p>
                      <p className="mt-0.5 flex items-center gap-2 text-sm text-foreground/90" title={row.to}>
                        <ArrowRight aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                        <span className="truncate">{row.to}</span>
                      </p>
                      {row.error && <p className="mt-1 text-xs text-destructive">Last try: {row.error}</p>}
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </div>
      </div>
    </Portal>
  );
}
