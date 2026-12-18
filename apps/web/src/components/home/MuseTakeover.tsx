// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Crown, Dices, Loader2, Play, UserRoundSearch } from "lucide-react";
import { PreviewClip } from "@/components/PreviewClip";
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

/** How many of their best run along the credits line. */
const BEST_SHOWN = 6;

/**
 * The muse as a letterbox: one wide cinema strip across the page, their
 * portrait at its left and one of their videos playing beside it; their name
 * set huge beneath, and their best running under that like opening credits.
 * Pointing at the strip or a credit plays that video there; otherwise it rests
 * on a dimmed still. Words never sit on the
 * picture, so it reads the same on the light theme as the dark.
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
  const { motion, hoverPreview, discreet } = useAppearance();
  const osReduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  const still = motion !== "full" || osReduced;
  const previews = hoverPreview && !discreet && !still;
  const [activeId, setActiveId] = useState<number | null>(null);
  // The strip holds a still until it or a credit is pointed at: a clip
  // playing by itself pulled the eye off the rest of Home.
  const [pointing, setPointing] = useState(false);
  const [failedClips, setFailedClips] = useState<ReadonlySet<number>>(() => new Set());
  const { performer } = muse;
  const best = muse.best.slice(0, BEST_SHOWN);
  const active = best.find((item) => item.id === activeId) ?? best[0];
  const portrait = performerPortraitUrl({ ...performer, representativeItemId: muse.best[0]?.id ?? null });
  const performerLink = { to: "/performer/$performerId", params: { performerId: String(performer.id) } } as const;

  return (
    <section aria-labelledby="muse-heading" className="-mx-4 md:-mx-6">
      {/* The strip. */}
      <div
        onMouseEnter={() => setPointing(true)}
        onMouseLeave={() => setPointing(false)}
        className="relative flex aspect-[4/5] w-full overflow-hidden bg-black sm:aspect-[2/1] md:aspect-[3/1] md:max-h-[56vh]"
      >
        {portrait && (
          <Link
            {...performerLink}
            aria-label={performer.name}
            className={cn("relative block h-full shrink-0 overflow-hidden", active ? "w-full sm:w-[34%]" : "w-full")}
          >
            <img
              src={portrait}
              alt=""
              className={cn("size-full object-cover object-top", !still && "muse-drift")}
            />
          </Link>
        )}
        {active && (
          <button
            type="button"
            onClick={() => onOpen(active.id, true)}
            aria-label={`Play ${active.title}`}
            className={cn("group relative h-full flex-1 overflow-hidden", portrait && "hidden sm:block")}
          >
            <img
              key={active.id}
              src={thumbnailUrl(active, "large")}
              alt=""
              className={cn(
                "absolute inset-0 size-full object-cover transition-[filter] duration-700",
                !pointing && "brightness-75 saturate-75",
              )}
              style={{ animation: "fadeIn 500ms ease-out" }}
            />
            {previews && pointing && !failedClips.has(active.id) && (
              <PreviewClip
                key={`clip-${active.id}`}
                itemId={active.id}
                onError={() => setFailedClips((failed) => new Set(failed).add(active.id))}
              />
            )}
            <span className="absolute bottom-4 right-4 flex size-12 items-center justify-center rounded-full bg-white/90 text-black opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
              <Play className="size-5 fill-current" />
            </span>
          </button>
        )}
      </div>

      {/* The title card. */}
      <div className="px-6 pt-8 md:px-12 md:pt-10">
        <div className="grid items-end gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
          <div className="min-w-0">
            <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.35em] text-primary">
              <Crown className="size-3.5" />
              Muse of the week
            </p>
            <h2
              id="muse-heading"
              className="sensitive mt-3 break-words text-[clamp(3.5rem,9vw,9rem)] font-black leading-[0.85] tracking-tighter"
            >
              <Link {...performerLink} className="hover:text-primary">
                {performer.name}
              </Link>
            </h2>
          </div>
          <div className="lg:pb-2">
            <p className="text-lg italic text-muted-foreground md:text-xl">{muse.line}</p>
            <div className="relative mt-5 flex flex-wrap items-center gap-x-6 gap-y-3">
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
          </div>
        </div>

        {/* The credits: their best, in one running line. */}
        {best.length > 0 && (
          <div className="mt-10">
            <h3 className="mb-3 text-xs font-semibold uppercase tracking-[0.25em] text-muted-foreground">
              Their best, in your collection
            </h3>
            <ol
              className="flex flex-wrap gap-x-8 gap-y-3"
              onMouseEnter={() => setPointing(true)}
              onMouseLeave={() => setPointing(false)}
            >
              {best.map((item, index) => {
                const lit = item.id === active?.id;
                return (
                  <li key={item.id} className="min-w-0 max-w-full">
                    <button
                      type="button"
                      onMouseEnter={() => setActiveId(item.id)}
                      onFocus={() => {
                        setActiveId(item.id);
                        setPointing(true);
                      }}
                      onBlur={() => setPointing(false)}
                      onClick={() => onOpen(item.id, false)}
                      className="group flex max-w-full items-baseline gap-2 text-left"
                    >
                      <span
                        className={cn(
                          "text-sm font-black tabular-nums transition-colors",
                          lit ? "text-primary" : "text-muted-foreground",
                        )}
                      >
                        {String(index + 1).padStart(2, "0")}
                      </span>
                      <span
                        className={cn(
                          "sensitive max-w-[22rem] truncate text-base font-semibold transition-colors md:text-lg",
                          lit ? "text-foreground" : "text-foreground/60 group-hover:text-foreground",
                        )}
                      >
                        {item.title}
                      </span>
                      {formatDuration(item.durationSeconds) && (
                        <span className="text-xs tabular-nums text-muted-foreground">
                          {formatDuration(item.durationSeconds)}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ol>
          </div>
        )}
      </div>

      <MuseOnStashDb muse={muse} />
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
    <div className="px-6 pt-4 md:px-12">
      <div className="flex flex-wrap items-center gap-x-8 gap-y-3">
        {muse.fresh.length > 0 && tab("fresh", `New on StashDB · ${muse.fresh.length}`)}
        {hasMissing && tab("missing", `Still missing · ${missing.count}`)}
        {hasMissing &&
          (performer.followed ? (
            <Link to="/wanted" className="text-xs font-medium text-primary hover:underline">
              Open Wanted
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
        aria-label="Search performers"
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
