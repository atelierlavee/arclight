// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Building2, Search, Users, X } from "lucide-react";
import { PerformerAvatar } from "@/components/PerformerAvatar";
import { fetchFollowing } from "@/lib/followingApi";
import { performerPortraitUrl } from "@/lib/performerApi";
import { qk } from "@/lib/queryKeys";
import { cn } from "@/lib/utils";

/** One choice in the sheet. The calendar keys by name, Wanted by muse id. */
export type SourceItem<K extends string | number> = { key: K; name: string; count: number };

/**
 * "From: Everyone →" on the calendar, "For: Everyone →" on Wanted: who a page
 * is narrowed to. It opens a sheet from the right edge listing everyone in
 * `items`, in the order given, each with their photo (studios with a
 * building) and count, with a search box. Everyone comes first and clears the
 * choice.
 */
export function SourcePicker<K extends string | number>({
  label,
  items,
  total,
  value,
  onPick,
}: {
  label: "From" | "For";
  items: SourceItem<K>[];
  /** The count beside Everyone. */
  total: number;
  value: K | null;
  onPick: (key: K | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  // Faces from who this profile follows, matched by name, since the calendar
  // only knows its sources by name.
  const { data: following } = useQuery({ queryKey: qk.following.list, queryFn: fetchFollowing, enabled: open });
  const faces = new Map((following?.performers ?? []).map((p) => [p.name, performerPortraitUrl(p)]));
  const studios = new Set((following?.studios ?? []).map((s) => s.name));

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  const needle = query.trim().toLowerCase();
  const rows: (SourceItem<K> | { key: null; name: null; count: number })[] = [
    ...(needle ? [] : [{ key: null, name: null, count: total }]),
    ...items.filter((item) => item.name.toLowerCase().includes(needle)),
  ];
  const selected = value === null ? null : (items.find((item) => item.key === value)?.name ?? null);
  const choose = (key: K | null) => {
    onPick(key);
    setOpen(false);
    setQuery("");
  };

  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
        className="group/from flex min-w-0 items-center gap-2 text-sm"
      >
        <span className="text-muted-foreground">{label}:</span>
        <span
          className={cn(
            "truncate font-semibold transition-colors group-hover/from:text-primary",
            selected !== null ? "sensitive text-primary" : "text-foreground",
          )}
        >
          {selected ?? "Everyone"}
        </span>
        <ArrowRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover/from:translate-x-0.5 group-hover/from:text-primary" />
      </button>

      {open && (
        <div
          className="fixed inset-0 z-50"
          role="dialog"
          aria-modal="true"
          aria-label={label === "From" ? "Who it's from" : "Who it's for"}
        >
          <button
            type="button"
            aria-label="Close"
            onClick={() => setOpen(false)}
            className="absolute inset-0 cursor-default bg-black/50 animate-fade-in"
          />
          <div className="absolute inset-y-0 right-0 flex w-[22rem] max-w-full animate-slide-in-right flex-col border-l border-white/10 bg-background/95 shadow-2xl backdrop-blur-xl">
            <div className="flex items-center justify-between px-5 pb-3 pt-5">
              <h2 className="text-xs font-semibold uppercase tracking-[0.3em] text-primary">{label}</h2>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close"
                className="flex size-8 items-center justify-center rounded-full text-muted-foreground hover:bg-foreground/[0.07] hover:text-foreground"
              >
                <X className="size-4" />
              </button>
            </div>
            <div className="px-5 pb-3">
              <div className="flex items-center gap-2 rounded-full bg-foreground/[0.06] px-3.5">
                <Search className="size-4 shrink-0 text-muted-foreground" />
                <input
                  autoFocus
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search who you follow…"
                  aria-label="Search who you follow"
                  className="w-full bg-transparent py-2 text-sm outline-none placeholder:text-muted-foreground"
                />
              </div>
            </div>
            <ul className="scrollbar-hide flex-1 overflow-y-auto px-2 pb-6">
              {rows.map(({ key, name, count }) => {
                const on = value === key;
                return (
                  <li key={key ?? ""}>
                    <button
                      type="button"
                      aria-pressed={on}
                      onClick={() => choose(key)}
                      className={cn(
                        "flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left transition-colors hover:bg-foreground/[0.06]",
                        on && "bg-primary/10",
                      )}
                    >
                      {name === null ? (
                        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-foreground/[0.08] text-muted-foreground">
                          <Users className="size-4" />
                        </span>
                      ) : studios.has(name) && !faces.has(name) ? (
                        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-foreground/[0.08] text-muted-foreground">
                          <Building2 className="size-4" />
                        </span>
                      ) : (
                        <PerformerAvatar
                          name={name}
                          src={faces.get(name)}
                          className={cn("sensitive size-10 shrink-0", on && "ring-2 ring-primary")}
                        />
                      )}
                      <span
                        className={cn(
                          "min-w-0 flex-1 truncate text-sm",
                          on ? "font-semibold text-primary" : "text-foreground",
                          name !== null && "sensitive",
                        )}
                      >
                        {name ?? "Everyone"}
                      </span>
                      <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{count}</span>
                    </button>
                  </li>
                );
              })}
              {rows.length === 0 && <li className="px-3 py-3 text-sm text-muted-foreground">No one by that name.</li>}
            </ul>
          </div>
        </div>
      )}
    </>
  );
}
