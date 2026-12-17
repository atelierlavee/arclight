// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Crown, Dices, Loader2, Play, UserRoundSearch } from "lucide-react";
import { StashDbSceneReel } from "@/components/StashDbSceneReel";
import { performerPortraitUrl } from "@/lib/performerApi";
import { thumbnailUrl } from "@/lib/mediaItemApi";
import { fetchMuse, fetchMuseCandidates, pickMuse, rerollMuse, weekParams, type Muse } from "@/lib/museApi";
import { qk } from "@/lib/queryKeys";
import { useFollowToggle } from "@/lib/useFollowToggle";
import { formatDuration } from "@/lib/utils";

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
    for (const queryKey of [qk.muse.current, qk.muse.history, qk.heroItems]) {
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
  const { performer } = muse;
  const portrait = performerPortraitUrl({ ...performer, representativeItemId: muse.best[0]?.id ?? null });

  return (
    <section aria-labelledby="muse-heading" className="relative overflow-hidden rounded-3xl bg-card/60 ring-1 ring-border">
      <div className="grid gap-6 p-5 md:grid-cols-[minmax(0,260px)_1fr] md:p-8">
        <Link
          to="/performer/$performerId"
          params={{ performerId: String(performer.id) }}
          className="group relative block aspect-[3/4] overflow-hidden rounded-2xl bg-muted"
        >
          {portrait ? (
            <img src={portrait} alt="" className="size-full object-cover object-top transition-transform duration-700 group-hover:scale-105" />
          ) : muse.best[0] ? (
            <img src={thumbnailUrl(muse.best[0], "large")} alt="" className="size-full object-cover" />
          ) : null}
          <span className="absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-full bg-primary px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.2em] text-primary-foreground shadow">
            <Crown className="size-3" />
            Muse
          </span>
        </Link>

        <div className="min-w-0 space-y-6">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.3em] text-primary">Muse of the week</p>
            <h2 id="muse-heading" className="sensitive mt-2 text-4xl font-black leading-none tracking-tighter md:text-6xl">
              <Link to="/performer/$performerId" params={{ performerId: String(performer.id) }} className="hover:underline">
                {performer.name}
              </Link>
            </h2>
            <p className="mt-3 text-base text-muted-foreground md:text-lg">{muse.line}</p>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              {muse.best[0] && (
                <button
                  type="button"
                  onClick={() => onOpen(muse.best[0].id, true)}
                  className="inline-flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
                >
                  <Play className="size-4 fill-current" />
                  Play their best
                </button>
              )}
              <button
                type="button"
                onClick={() => reroll.mutate()}
                disabled={reroll.isPending}
                className="inline-flex items-center gap-2 rounded-full border border-border px-4 py-2 text-sm hover:bg-accent disabled:opacity-50"
              >
                {reroll.isPending ? <Loader2 className="size-4 animate-spin" /> : <Dices className="size-4" />}
                Reroll
              </button>
              <button
                type="button"
                onClick={() => setChoosing((open) => !open)}
                aria-expanded={choosing}
                className="inline-flex items-center gap-2 rounded-full border border-border px-4 py-2 text-sm hover:bg-accent"
              >
                <UserRoundSearch className="size-4" />
                Pick my muse
              </button>
            </div>
            {choosing && (
              <MusePicker currentId={performer.id} pending={pick.isPending} onPick={(id) => pick.mutate(id)} />
            )}
          </div>

          {muse.best.length > 0 && (
            <div>
              <h3 className="mb-3 text-xs font-semibold uppercase tracking-[0.25em] text-muted-foreground">
                Their best, in your collection
              </h3>
              <div className="-mx-1 flex gap-3 overflow-x-auto px-1 pb-2">
                {muse.best.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onOpen(item.id, false)}
                    className="group w-44 shrink-0 text-left"
                    aria-label={item.title}
                  >
                    <span className="relative block aspect-video overflow-hidden rounded-xl bg-muted">
                      <img src={thumbnailUrl(item)} alt="" loading="lazy" className="size-full object-cover transition-transform group-hover:scale-105" />
                      {formatDuration(item.durationSeconds) && (
                        <span className="absolute bottom-1.5 right-1.5 rounded bg-black/70 px-1.5 py-0.5 text-[10px] tabular-nums text-white">
                          {formatDuration(item.durationSeconds)}
                        </span>
                      )}
                    </span>
                    <span className="sensitive mt-1.5 block truncate text-sm font-medium">{item.title}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {muse.fresh.length > 0 && (
            <div>
              <h3 className="mb-3 text-xs font-semibold uppercase tracking-[0.25em] text-muted-foreground">
                Newest from them on StashDB
              </h3>
              <StashDbSceneReel scenes={muse.fresh} />
            </div>
          )}

          {muse.missing.linked && muse.missing.count > 0 && (
            <StillMissing muse={muse} />
          )}
        </div>
      </div>
    </section>
  );
}

/** What you don't have of theirs, and the one tap that sends it to Wanted. */
function StillMissing({ muse }: { muse: Muse }) {
  const { setFollowed, pending } = useFollowToggle();
  const { performer, missing } = muse;
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-[0.25em] text-muted-foreground">
          Still missing · {missing.count}
        </h3>
        {performer.followed ? (
          <Link to="/wanted" className="rounded-full border border-border px-3 py-1 text-xs hover:bg-accent">
            Open Wanted
          </Link>
        ) : (
          <button
            type="button"
            disabled={pending === `performer:${performer.id}`}
            onClick={() => void setFollowed({ kind: "performer", id: performer.id, name: performer.name }, true)}
            className="rounded-full bg-secondary px-3 py-1 text-xs hover:bg-accent disabled:opacity-50"
            title="Following them puts what you're missing on Wanted"
          >
            Follow to hunt them all
          </button>
        )}
      </div>
      <StashDbSceneReel scenes={missing.scenes} />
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
    <div className="mt-3 max-w-sm rounded-xl border border-border bg-popover p-2 shadow-lg">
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
