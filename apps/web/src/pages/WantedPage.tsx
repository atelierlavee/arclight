// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Loader2, RefreshCw } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { PageBody } from "@/components/PageBody";
import { PageRibbon } from "@/components/PageRibbon";
import { StashDbSceneReel } from "@/components/StashDbSceneReel";
import { SuggestedPerformers } from "@/components/SuggestedPerformers";
import { HuntRing } from "@/components/HuntRing";
import { WantedHunt } from "@/components/WantedHunt";
import { fetchLibraryWanted, refreshWanted, type LibraryWanted } from "@/lib/missingScenesApi";
import { dismissRelease, timeAgo } from "@/lib/releasesApi";
import { useIsOwner } from "@/lib/profile";
import { qk } from "@/lib/queryKeys";

/**
 * Wanted: the StashDB scenes of the performers this profile follows that
 * aren't in the library, only at studios you already have videos from, the
 * performer you're missing most from first. Their catalogues are fetched
 * in the background (daily, for any older than a week), so this page only
 * reads what was kept; the owner can check now.
 */
export function WantedPage() {
  const queryClient = useQueryClient();
  const isOwner = useIsOwner();
  const { data, isLoading } = useQuery({ queryKey: qk.wanted.library, queryFn: fetchLibraryWanted });
  const refresh = useMutation({
    mutationFn: refreshWanted,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: qk.wanted.all }),
  });
  const hide = useMutation({
    mutationFn: dismissRelease,
    onMutate: (sceneId) =>
      queryClient.setQueryData<LibraryWanted>(qk.wanted.library, (current) =>
        current
          ? {
              ...current,
              performers: current.performers
                .map((group) =>
                  group.missing.some((scene) => scene.sceneId === sceneId)
                    ? { ...group, count: group.count - 1, missing: group.missing.filter((scene) => scene.sceneId !== sceneId) }
                    : group,
                )
                .filter((group) => group.count > 0),
              total: Math.max(0, current.total - 1),
            }
          : current,
      ),
    onError: () => void queryClient.invalidateQueries({ queryKey: qk.wanted.library }),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: qk.wanted.performers });
      void queryClient.invalidateQueries({ queryKey: qk.releases });
    },
  });

  const groups = data?.performers ?? [];
  const total = data?.total ?? 0;

  return (
    <AppShell title="Wanted" ownHeading>
      <div className="relative isolate">
        <PageRibbon />
        <PageBody className="space-y-20 pb-24">
          <header className="space-y-5 pt-6 md:pt-12">
            <p className="text-xs font-semibold uppercase tracking-[0.3em] text-primary">Wanted</p>
            <h1 className="text-5xl font-black leading-[0.92] tracking-tighter md:text-8xl">
              {isLoading ? (
                "Looking…"
              ) : (
                <>
                  <span className="tabular-nums text-primary">{total.toLocaleString()}</span>{" "}
                  {total === 1 ? "scene" : "scenes"}
                  <br className="hidden md:block" /> you don't have
                </>
              )}
            </h1>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-3 text-sm text-muted-foreground">
              <span>
                From StashDB: the performers you follow, at studios you collect.{" "}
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

          {data?.configured && <WantedHunt data={data} />}

          {data && !data.configured && (
            <p className="max-w-xl text-muted-foreground">
              Set <code className="text-foreground">STASHDB_API_KEY</code> on the server to see the StashDB scenes
              you don't have.
            </p>
          )}
          {data?.configured && groups.length === 0 && (
            <p className="max-w-xl text-muted-foreground">
              {data.checkedAt
                ? "Nothing missing: you have every scene of the performers you follow at studios you collect, or you've hidden the rest."
                : "Nothing checked yet. Follow performers and link them to StashDB from their page; their scenes are fetched once a day."}
            </p>
          )}

          {groups.map(({ performer, count, owned, missing }) => (
            <section key={performer.id} className="space-y-6">
              <Link
                to="/performer/$performerId"
                params={{ performerId: String(performer.id) }}
                className="group flex items-end gap-4 md:gap-6"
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
              <StashDbSceneReel
                scenes={missing}
                onHide={(sceneId) => hide.mutate(sceneId)}
                hideLabel="Hide (have it, or not interested)"
                size="lg"
              />
            </section>
          ))}

          <SuggestedPerformers />
        </PageBody>
      </div>
    </AppShell>
  );
}
