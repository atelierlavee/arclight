// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { HuntRing } from "@/components/HuntRing";
import type { LibraryWanted } from "@/lib/missingScenesApi";
import { pkey } from "@/lib/profileStorage";
import { cn } from "@/lib/utils";

type Sort = "closest" | "missing";

/** Where the finished hunts already celebrated are kept, per profile. */
const CELEBRATED_KEY = "wanted-hunt-celebrated";

function readCelebrated(): Set<number> {
  try {
    const parsed = JSON.parse(localStorage.getItem(pkey(CELEBRATED_KEY)) ?? "[]") as unknown;
    return new Set(Array.isArray(parsed) ? parsed.filter((n): n is number => typeof n === "number") : []);
  } catch {
    return new Set();
  }
}

type Hunt = { id: number; name: string; owned: number; total: number };

/**
 * The hunt: every performer you follow as a ring, filled with how much of
 * their catalogue (at studios you collect) you already have. Closest to
 * finished first, or most still to find. A hunt finished since you last
 * looked swells gently, once.
 */
export function WantedHunt({ data }: { data: LibraryWanted }) {
  const [sort, setSort] = useState<Sort>("closest");
  // Read once, so the glow plays for this visit even though it's marked
  // seen straight away.
  const [celebrated] = useState(readCelebrated);

  const hunts = useMemo<Hunt[]>(() => {
    const all: Hunt[] = [
      ...data.performers.map((g) => ({ id: g.performer.id, name: g.performer.name, owned: g.owned, total: g.owned + g.count })),
      ...(data.complete ?? []).map((g) => ({ id: g.performer.id, name: g.performer.name, owned: g.owned, total: g.owned })),
    ];
    const missing = (h: Hunt) => h.total - h.owned;
    return all.sort((a, b) =>
      sort === "closest"
        ? b.owned / b.total - a.owned / a.total || missing(a) - missing(b) || a.name.localeCompare(b.name)
        : missing(b) - missing(a) || a.name.localeCompare(b.name),
    );
  }, [data, sort]);

  const completeIds = (data.complete ?? []).map((g) => g.performer.id);
  useEffect(() => {
    if (completeIds.length === 0) return;
    try {
      localStorage.setItem(pkey(CELEBRATED_KEY), JSON.stringify([...new Set([...celebrated, ...completeIds])]));
    } catch {
      // Only means the glow plays again next time.
    }
    // The ids, not the array, decide whether there is anything new to keep.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [completeIds.join(",")]);

  if (hunts.length === 0) return null;
  const done = hunts.filter((h) => h.owned >= h.total).length;

  return (
    <section className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
        <div className="space-y-3">
          <h2 className="flex items-center gap-3 text-xs font-semibold uppercase tracking-[0.35em] text-primary">
            <span className="h-px w-8 bg-primary/60" />
            The hunt
          </h2>
          <p className="text-sm text-muted-foreground">
            How much of each obsession you already own, at the studios you collect.
            {done > 0 && (
              <>
                {" "}
                <span className="font-semibold text-foreground">{done}</span> complete.
              </>
            )}
          </p>
        </div>
        <div className="flex gap-6 text-xs font-semibold uppercase tracking-[0.2em]">
          {(
            [
              ["closest", "Closest to complete"],
              ["missing", "Most to find"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => setSort(value)}
              aria-pressed={sort === value}
              className={cn(
                "border-b-2 pb-1 transition-colors",
                sort === value
                  ? "border-primary text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <ol className="scrollbar-hide -mx-6 flex snap-x gap-8 overflow-x-auto scroll-px-6 px-6 pb-2 md:-mx-14 md:scroll-px-14 md:px-14">
        {hunts.map((hunt) => {
          const complete = hunt.owned >= hunt.total;
          return (
            <li key={hunt.id} className="w-28 shrink-0 snap-start">
              <Link
                to="/performer/$performerId"
                params={{ performerId: String(hunt.id) }}
                className="group flex flex-col items-center gap-3 text-center"
              >
                <HuntRing
                  performerId={hunt.id}
                  owned={hunt.owned}
                  total={hunt.total}
                  celebrate={complete && !celebrated.has(hunt.id)}
                />
                <span className="w-full space-y-0.5">
                  <span className="sensitive block truncate text-sm font-semibold transition-colors group-hover:text-primary">
                    {hunt.name}
                  </span>
                  <span
                    className={cn(
                      "block text-xs tabular-nums",
                      complete ? "font-semibold uppercase tracking-[0.2em] text-primary" : "text-muted-foreground",
                    )}
                  >
                    {complete ? "Complete" : `${hunt.owned} of ${hunt.total}`}
                  </span>
                </span>
              </Link>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
