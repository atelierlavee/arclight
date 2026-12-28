// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Crown, Dices, Loader2, Play, UserRoundSearch } from "lucide-react";
import { StashDbSceneReel } from "@/components/StashDbSceneReel";
import { performerPortraitUrl } from "@/lib/performerApi";
import { thumbnailUrl } from "@/lib/mediaItemApi";
import { fetchMuse, fetchMuseCandidates, pickMuse, rerollMuse, weekParams, type Muse } from "@/lib/museApi";
import { qk } from "@/lib/queryKeys";
import { useFollowToggle } from "@/lib/useFollowToggle";
import { useAppearance } from "@/lib/appearance";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { cn, formatDuration } from "@/lib/utils";

type Open = (id: number, autoPlay: boolean) => void;

/**
 * "Their week": the muse of the week's own section on Home — who it is, their
 * best videos here, what's new from them on StashDB, and what you still
 * don't have. Renders nothing when this profile has nobody to draw from.
 */
export function MuseTakeover({ onOpen }: { onOpen: Open }) {
  const queryClient = useQueryClient();
  const { week } = weekParams();
  const { data } = useQuery({ queryKey: qk.muse.week(week), queryFn: fetchMuse, staleTime: 5 * 60_000 });
  const [choosing, setChoosing] = useState(false);

  const settle = (next: { muse: Muse | null }) => {
    queryClient.setQueryData(qk.muse.week(week), next);
    for (const queryKey of [qk.muse.current, qk.muse.history]) {
      void queryClient.invalidateQueries({ queryKey });
    }
    void queryClient.invalidateQueries({ queryKey: qk.feedMomentsAll });
  };
  const reroll = useMutation({ mutationFn: rerollMuse, onSuccess: settle });
  const pick = useMutation({
    mutationFn: pickMuse,
    onSuccess: (next) => {
      settle(next);
      setChoosing(false);
    },
  });

  const muse = data?.muse;
  if (!muse) return null;
  return (
    <MuseScene
      muse={muse}
      onOpen={onOpen}
      rerolling={reroll.isPending}
      onReroll={() => reroll.mutate()}
      choosing={choosing}
      onToggleChoosing={() => setChoosing((open) => !open)}
      picker={<MusePicker currentId={muse.performer.id} pending={pick.isPending} onPick={(id) => pick.mutate(id)} />}
    />
  );
}

/** How many of their best are listed. */
const BEST_SHOWN = 6;

/**
 * The muse, cut on a slant: their picture in black and white fills a wedge on
 * the left, edged in the accent, and beside it who they are (the name set
 * huge, the line about them, what you can do) over their best as a numbered
 * list with small stills. On a phone the picture sits on top, its foot cut on
 * the same slant.
 */
function MuseScene({
  muse,
  onOpen,
  rerolling,
  onReroll,
  choosing,
  onToggleChoosing,
  picker,
}: {
  muse: Muse;
  onOpen: Open;
  rerolling: boolean;
  onReroll: () => void;
  choosing: boolean;
  onToggleChoosing: () => void;
  picker: ReactNode;
}) {
  const { motion } = useAppearance();
  const osReduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  const still = motion !== "full" || osReduced;
  const { performer } = muse;
  const best = muse.best.slice(0, BEST_SHOWN);
  const portrait = performerPortraitUrl({ ...performer, representativeItemId: muse.best[0]?.id ?? null });
  const performerLink = { to: "/performer/$performerId", params: { performerId: String(performer.id) } } as const;

  return (
    <section aria-labelledby="muse-heading" className="relative -mx-4 overflow-hidden md:-mx-6 lg:min-h-[40rem]">
      {/* The wedge: an accent edge first, then the picture just inside it. */}
      {portrait && (
        <Link
          {...performerLink}
          aria-label={performer.name}
          className="relative block aspect-[4/5] w-full sm:aspect-[16/10] lg:absolute lg:inset-y-0 lg:left-0 lg:aspect-auto lg:w-[52%]"
        >
          <span
            aria-hidden
            className="absolute inset-0 bg-gradient-to-b from-[#ff2d95] to-[#b026ff] [clip-path:polygon(0_0,100%_0,100%_88%,0_100%)] lg:[clip-path:polygon(0_0,100%_0,74%_100%,0_100%)]"
          />
          <span className="absolute inset-0 overflow-hidden [clip-path:polygon(0_0,100%_0,100%_86.5%,0_98.5%)] lg:[clip-path:polygon(0_0,99.2%_0,73.2%_100%,0_100%)]">
            <img
              src={portrait}
              alt=""
              className={cn("sensitive size-full object-cover object-top grayscale", !still && "muse-drift")}
            />
            <span className="absolute inset-0 bg-black/25" />
          </span>
        </Link>
      )}

      {/* Who they are, and their best. */}
      <div className="relative px-6 pt-10 md:px-14 lg:ml-[44%] lg:py-14 lg:pl-0">
        <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.35em] text-primary">
          <Crown className="size-3.5" />
          Muse of the week
        </p>
        <h2
          id="muse-heading"
          className="sensitive mt-4 break-words text-[clamp(3rem,6.5vw,6.5rem)] font-black leading-[0.85] tracking-tighter"
        >
          <Link {...performerLink} className="transition-colors hover:text-primary">
            {performer.name}
          </Link>
        </h2>
        <p className="mt-5 max-w-lg text-lg italic text-muted-foreground">{muse.line}</p>
        <div className="relative mt-7 flex flex-wrap items-center gap-x-6 gap-y-3">
          {muse.best[0] && (
            <button
              type="button"
              onClick={() => onOpen(muse.best[0].id, true)}
              className="inline-flex h-11 items-center gap-2 rounded-full bg-primary px-6 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
            >
              <Play className="size-4 fill-current" />
              Play their best
            </button>
          )}
          <button
            type="button"
            onClick={onReroll}
            disabled={rerolling}
            className="inline-flex items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground disabled:opacity-50"
          >
            {rerolling ? <Loader2 className="size-4 animate-spin" /> : <Dices className="size-4" />}
            Reroll
          </button>
          <button
            type="button"
            onClick={onToggleChoosing}
            aria-expanded={choosing}
            className="inline-flex items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground"
          >
            <UserRoundSearch className="size-4" />
            Pick my muse
          </button>
          {choosing && <div className="absolute left-0 top-full z-30 w-full max-w-sm">{picker}</div>}
        </div>

        {best.length > 0 && (
          <ol className="mt-10 max-w-2xl space-y-1">
            {best.map((item, index) => (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => onOpen(item.id, false)}
                  className="group flex w-full items-center gap-4 rounded-lg py-1.5 pr-3 text-left transition-colors hover:bg-foreground/[0.04]"
                >
                  <span className="w-6 shrink-0 font-mono text-xs tabular-nums text-muted-foreground/70 transition-colors group-hover:text-primary">
                    {String(index + 1).padStart(2, "0")}
                  </span>
                  <span className="relative aspect-video w-20 shrink-0 overflow-hidden rounded-md bg-secondary ring-1 ring-white/[0.06] transition-[box-shadow] group-hover:ring-primary/60">
                    <img
                      src={thumbnailUrl(item, "small")}
                      alt=""
                      className="sensitive absolute inset-0 size-full object-cover"
                    />
                  </span>
                  <span className="sensitive min-w-0 flex-1 truncate text-sm font-bold text-foreground/70 transition-colors group-hover:text-foreground md:text-base">
                    {item.title}
                  </span>
                  {formatDuration(item.durationSeconds) && (
                    <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                      {formatDuration(item.durationSeconds)}
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ol>
        )}

        <MuseOnStashDb muse={muse} />
      </div>
    </section>
  );
}

/**
 * What StashDB has of theirs, as one quiet line under the scene: what's new
 * and what you're still missing, each opening its reel when asked.
 */
function MuseOnStashDb({ muse }: { muse: Muse }) {
  const { setFollowed, pending } = useFollowToggle();
  const [open, setOpen] = useState<"fresh" | "missing" | null>(null);
  const { performer, missing } = muse;
  const hasMissing = missing.linked && missing.count > 0;
  if (muse.fresh.length === 0 && !hasMissing) return null;

  const toggle = (which: "fresh" | "missing") => setOpen((current) => (current === which ? null : which));
  const tab = (which: "fresh" | "missing", label: string) => (
    <button
      type="button"
      onClick={() => toggle(which)}
      aria-expanded={open === which}
      className={cn(
        "inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.25em] transition-colors",
        open === which ? "text-foreground" : "text-muted-foreground hover:text-foreground",
      )}
    >
      {label}
      <ChevronDown className={cn("size-3.5 transition-transform", open === which && "rotate-180")} />
    </button>
  );

  return (
    <div className="pt-10">
      <div className="flex flex-wrap items-center gap-x-8 gap-y-3">
        {muse.fresh.length > 0 && tab("fresh", `New on StashDB · ${muse.fresh.length}`)}
        {hasMissing && tab("missing", `Still missing · ${missing.count}`)}
        {hasMissing &&
          (performer.followed ? (
            <Link to="/wanted" className="text-xs font-medium text-primary hover:underline">
              All muses in Wanted
            </Link>
          ) : (
            <button
              type="button"
              disabled={pending === `performer:${performer.id}`}
              onClick={() => void setFollowed({ kind: "performer", id: performer.id, name: performer.name }, true)}
              className="text-xs font-medium text-primary hover:underline disabled:opacity-50"
              title="Following them puts what you're missing on Wanted"
            >
              Follow to hunt them all
            </button>
          ))}
      </div>
      {open === "fresh" && (
        <div className="mt-4">
          <StashDbSceneReel scenes={muse.fresh} />
        </div>
      )}
      {open === "missing" && (
        <div className="mt-4">
          <StashDbSceneReel scenes={missing.scenes} />
        </div>
      )}
    </div>
  );
}

function MusePicker({
  currentId,
  pending,
  onPick,
}: {
  currentId: number;
  pending: boolean;
  onPick: (id: number) => void;
}) {
  const { data } = useQuery({ queryKey: qk.muse.candidates, queryFn: fetchMuseCandidates });
  const [query, setQuery] = useState("");
  const people = (data?.performers ?? []).filter(
    (p) => p.id !== currentId && p.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <div className="mt-3 rounded-xl border border-border bg-popover p-2 shadow-lg">
      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search your favourites and follows"
        aria-label="Search muses"
        className="mb-2 w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-sm outline-none focus:ring-2 focus:ring-ring"
      />
      <ul className="max-h-56 overflow-y-auto text-sm">
        {people.map((p) => (
          <li key={p.id}>
            <button
              type="button"
              disabled={pending}
              onClick={() => onPick(p.id)}
              className="sensitive w-full rounded-md px-2.5 py-1.5 text-left hover:bg-accent disabled:opacity-50"
            >
              {p.name}
            </button>
          </li>
        ))}
        {data && people.length === 0 && <li className="px-2.5 py-1.5 text-muted-foreground">No one else to choose.</li>}
      </ul>
    </div>
  );
}
