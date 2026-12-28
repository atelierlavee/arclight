// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { ArrowRight, Loader2, RefreshCw } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { FeedTabs } from "@/components/feed/FeedTabs";
import { PageBody } from "@/components/PageBody";
import { PageRibbon } from "@/components/PageRibbon";
import { SourcePicker } from "@/components/SourcePicker";
import { StashDbSceneReel } from "@/components/StashDbSceneReel";
import { SuggestedPerformers } from "@/components/SuggestedPerformers";
import { HuntRing } from "@/components/HuntRing";
import { WantedHunt } from "@/components/WantedHunt";
import { fetchLibraryWanted, fetchPerformerWanted, refreshWanted } from "@/lib/missingScenesApi";
import { fetchPerformer } from "@/lib/performerApi";
import { timeAgo } from "@/lib/releasesApi";
import { useIsOwner } from "@/lib/profile";
import { qk } from "@/lib/queryKeys";
import { cn } from "@/lib/utils";

const routeApi = getRouteApi("/wanted");

const STUDIO_OPTIONS: { value: "collected" | "all"; label: string }[] = [
  { value: "collected", label: "Studios you collect" },
  { value: "all", label: "Every studio" },
];

/**
 * Wanted: the StashDB scenes of the performers this profile follows that
 * aren't in the library, only at studios you already have videos from, the
 * performer you're missing most from first. Their catalogues are fetched
 * in the background (daily, for any older than a week), so this page only
 * reads what was kept; the owner can check now.
 *
 * `?performerId=` narrows it to one muse: all her missing scenes in a grid,
 * with a switch to widen them to every studio (`&allStudios=true`), and nothing
 * about everyone else.
 */
export function WantedPage() {
  const queryClient = useQueryClient();
  const isOwner = useIsOwner();
  const navigate = useNavigate();
  const { performerId, allStudios } = routeApi.useSearch();
  const studioScope = allStudios ? "all" : "collected";
  const { data, isLoading: libraryLoading } = useQuery({ queryKey: qk.wanted.library, queryFn: fetchLibraryWanted });
  // Hers alone, from the same endpoint as her page, so a muse you don't
  // follow works too.
  const { data: hers, isLoading: hersLoading } = useQuery({
    queryKey: qk.wanted.performer(performerId ?? 0, studioScope),
    queryFn: () => fetchPerformerWanted(performerId!, { allStudios: studioScope === "all" }),
    enabled: performerId !== undefined,
    staleTime: 10 * 60_000,
  });
  const group = data?.performers.find((g) => g.performer.id === performerId);
  // Her name, from her muse record when she isn't among the muses listed.
  const { data: record } = useQuery({
    queryKey: qk.performer.detail(performerId ?? 0),
    queryFn: () => fetchPerformer(performerId!),
    enabled: performerId !== undefined && !!data && !group,
  });
  const herName = group?.performer.name ?? record?.name ?? null;
  const refresh = useMutation({
    mutationFn: refreshWanted,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: qk.wanted.all }),
  });

  const groups = data?.performers ?? [];
  const filtered = performerId !== undefined;
  const isLoading = filtered ? hersLoading : libraryLoading;
  const total = (filtered ? hers?.missing.length : data?.total) ?? 0;

  // Your muses with something missing, most missing first as the server sorts
  // them; one given in the URL but not among them is added.
  const items = groups.map((g) => ({ key: g.performer.id, name: g.performer.name, count: g.count }));
  if (filtered && !group && herName) items.push({ key: performerId, name: herName, count: hers?.missing.length ?? 0 });
  const pick = (id: number | null) => void navigate({ to: "/wanted", search: id === null ? {} : { performerId: id } });
  // The switch replaces the entry, so back leaves her rather than stepping
  // through every flip.
  const setScope = (scope: "collected" | "all") =>
    void navigate({
      to: "/wanted",
      search: { performerId, allStudios: scope === "all" ? true : undefined },
      replace: true,
    });

  return (
    <AppShell title="Wanted" ownHeading>
      <div className="relative isolate">
        <PageRibbon />
        <PageBody className="space-y-20 pb-24">
          <header className="space-y-5 pt-6 md:pt-12">
            <FeedTabs view="wanted" className="justify-start pt-[56px]" />
            <p className="text-xs font-semibold uppercase tracking-[0.3em] text-primary">Wanted</p>
            <h1 className="text-5xl font-black leading-[0.92] tracking-tighter md:text-8xl">
              {isLoading ? (
                "Looking…"
              ) : filtered ? (
                <>
                  <span className="tabular-nums text-primary">{total.toLocaleString()}</span>{" "}
                  {total === 1 ? "scene" : "scenes"} of <span className="sensitive">{herName ?? "hers"}</span>
                  <br className="hidden md:block" /> you haven't had yet
                </>
              ) : (
                <>
                  <span className="tabular-nums text-primary">{total.toLocaleString()}</span>{" "}
                  {total === 1 ? "scene" : "scenes"}
                  <br className="hidden md:block" /> you haven't had yet
                </>
              )}
            </h1>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-3 text-sm text-muted-foreground">
              {data?.configured && (
                <SourcePicker label="For" items={items} total={data.total} value={performerId ?? null} onPick={pick} />
              )}
              <span>
                {!filtered
                  ? "Hunted down on StashDB: every scene from the muses you follow, at the studios you collect."
                  : studioScope === "all"
                    ? "Hunted down on StashDB: every scene of hers, from every studio."
                    : "Hunted down on StashDB: every scene of hers, at the studios you collect."}{" "}
                {data?.checkedAt ? `Checked ${timeAgo(data.checkedAt)}.` : data?.configured ? "Not checked yet." : ""}
              </span>
              {isOwner && data?.configured && (
                <button
                  type="button"
                  onClick={() => refresh.mutate()}
                  disabled={refresh.isPending}
                  className="flex items-center gap-1.5 border-b border-foreground/40 pb-0.5 font-semibold text-foreground transition-colors hover:border-primary hover:text-primary disabled:opacity-50"
                >
                  {refresh.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
                  {refresh.isPending ? "Checking StashDB…" : "Check now"}
                </button>
              )}
            </div>
          </header>

          {filtered && data?.configured && (
            <section className="space-y-8">
              <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
                <div role="radiogroup" aria-label="Which studios" className="flex shrink-0 rounded-full bg-foreground/[0.06] p-1">
                  {STUDIO_OPTIONS.map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      role="radio"
                      aria-checked={studioScope === option.value}
                      onClick={() => setScope(option.value)}
                      className={cn(
                        "rounded-full px-3.5 py-1 text-xs font-semibold transition-colors",
                        studioScope === option.value
                          ? "bg-foreground text-background"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
                  <Link
                    to="/performer/$performerId"
                    params={{ performerId: String(performerId) }}
                    className="inline-flex items-center gap-1 font-medium text-foreground hover:text-primary"
                  >
                    Her page <ArrowRight className="size-3.5" />
                  </Link>
                  <Link
                    to="/feed"
                    search={{ view: "calendar", performerId }}
                    className="inline-flex items-center gap-1 font-medium text-foreground hover:text-primary"
                  >
                    On the calendar <ArrowRight className="size-3.5" />
                  </Link>
                </div>
              </div>
              {hers && !hers.linked && (
                <p className="max-w-xl text-muted-foreground">
                  Not linked to StashDB yet. Link her from her page and her scenes get tracked down.
                </p>
              )}
              {hers?.linked && hers.missing.length === 0 && (
                <p className="max-w-xl text-muted-foreground">
                  {studioScope === "all"
                    ? "Gorged. You own every scene of hers, or you've hidden the rest."
                    : "Gorged. You own every scene of hers at the studios you collect. Every studio may hold more."}
                </p>
              )}
              {hers?.linked && hers.missing.length > 0 && <StashDbSceneReel scenes={hers.missing} size="lg" grid />}
            </section>
          )}

          {!filtered && data?.configured && <WantedHunt data={data} />}

          {data && !data.configured && (
            <p className="max-w-xl text-muted-foreground">
              Set <code className="text-foreground">STASHDB_API_KEY</code> on the server to see the StashDB scenes
              you don't have.
            </p>
          )}
          {!filtered && data?.configured && groups.length === 0 && (
            <p className="max-w-xl text-muted-foreground">
              {data.checkedAt
                ? "Gorged. You own every scene from the muses you follow at the studios you collect, or you've hidden the rest."
                : "Nothing to hunt yet. Feed the obsession: follow the muses you can't stop thinking about and link them to StashDB from their page. Their scenes get tracked down daily."}
            </p>
          )}

          {!filtered &&
            groups.map(({ performer, count, owned, missing }) => (
              <section key={performer.id} className="space-y-6">
                <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
                  <Link
                    to="/performer/$performerId"
                    params={{ performerId: String(performer.id) }}
                    className="group flex min-w-0 items-end gap-4 md:gap-6"
                  >
                    <HuntRing performerId={performer.id} owned={owned ?? 0} total={(owned ?? 0) + count} size={80} />
                    <span className="min-w-0">
                      <span className="sensitive block truncate text-3xl font-black tracking-tight transition-colors group-hover:text-primary md:text-5xl">
                        {performer.name}
                      </span>
                      <span className="text-xs font-semibold uppercase tracking-[0.25em] text-muted-foreground">
                        <span className="tabular-nums">{count.toLocaleString()}</span> missing
                        {owned > 0 && <span className="normal-case tracking-normal"> · you have {owned.toLocaleString()}</span>}
                        {count > missing.length && <span className="normal-case tracking-normal"> · newest {missing.length}, all on their page</span>}
                      </span>
                    </span>
                  </Link>
                  <Link
                    to="/wanted"
                    search={{ performerId: performer.id }}
                    className="inline-flex shrink-0 items-center gap-1 pb-1 text-sm font-medium text-muted-foreground hover:text-primary"
                  >
                    Only her <ArrowRight className="size-3.5" />
                  </Link>
                </div>
                <StashDbSceneReel
                  scenes={missing}
                  size="lg"
                />
              </section>
            ))}

          {!filtered && <SuggestedPerformers />}
        </PageBody>
      </div>
    </AppShell>
  );
}
