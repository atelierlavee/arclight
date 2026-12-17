// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Crown } from "lucide-react";
import { fetchMuseHistory, type PastMuse } from "@/lib/museApi";
import { performerImageUrl } from "@/lib/performerApi";
import { qk } from "@/lib/queryKeys";
import { cn } from "@/lib/utils";

function weekLabel(week: string): string {
  const date = new Date(`${week}T00:00:00`);
  if (Number.isNaN(date.getTime())) return week;
  return date.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

/** Every muse this profile has had, newest first: the current one crowned. */
export function MuseHallOfFame() {
  const { data } = useQuery({ queryKey: qk.muse.history, queryFn: fetchMuseHistory });
  const muses = data?.muses ?? [];
  if (muses.length === 0) return null;
  return (
    <section className="space-y-5">
      <div className="space-y-1">
        <h2 className="flex items-center gap-3 text-xs font-semibold uppercase tracking-[0.3em] text-primary">
          <span className="h-px w-8 bg-primary/60" />
          Hall of muses
        </h2>
        <p className="text-sm text-muted-foreground">Every week, someone owned you. Here's the list.</p>
      </div>
      <ol className="flex gap-4 overflow-x-auto pb-2">
        {muses.map((muse) => (
          <HallEntry key={muse.week} muse={muse} />
        ))}
      </ol>
    </section>
  );
}

function HallEntry({ muse }: { muse: PastMuse }) {
  const { performer } = muse;
  const src = performerImageUrl({ ...performer, hasBanner: false }, "avatar");
  return (
    <li className="w-24 shrink-0">
      <Link
        to="/performer/$performerId"
        params={{ performerId: String(performer.id) }}
        className="group flex flex-col items-center gap-2 text-center"
      >
        <span
          className={cn(
            "relative flex size-20 items-center justify-center overflow-hidden rounded-full bg-muted ring-2 ring-border transition group-hover:ring-primary",
            muse.current && "ring-primary shadow-[0_0_18px_rgba(255,45,149,0.45)]",
          )}
        >
          {src ? (
            <img src={src} alt="" className="size-full object-cover" loading="lazy" />
          ) : (
            <span className="text-2xl font-semibold text-muted-foreground">{performer.name.slice(0, 1)}</span>
          )}
          {muse.current && (
            <span className="absolute bottom-0 inset-x-0 flex justify-center bg-primary/90 py-0.5 text-primary-foreground">
              <Crown className="size-3" />
            </span>
          )}
        </span>
        <span className="sensitive line-clamp-2 text-xs font-medium">{performer.name}</span>
        <span className="text-[10px] uppercase tracking-wider text-muted-foreground">
          {muse.current ? "This week" : weekLabel(muse.week)}
        </span>
      </Link>
    </li>
  );
}
