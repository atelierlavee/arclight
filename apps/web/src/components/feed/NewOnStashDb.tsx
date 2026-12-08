// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Loader2, RefreshCw } from "lucide-react";
import { useProfile } from "@/lib/profile";
import { qk } from "@/lib/queryKeys";
import { checkReleases, dismissRelease, fetchReleases, timeAgo } from "@/lib/releasesApi";
import { StashDbSceneReel } from "../StashDbSceneReel";

/**
 * New scenes on StashDB from who you follow, that aren't in your library.
 * Checked once a day on the server; the owner can check now. Each opens on
 * StashDB, and can be dismissed from this profile's feed.
 */
export function NewOnStashDb() {
  const queryClient = useQueryClient();
  const { isOwner } = useProfile();
  const { data } = useQuery({ queryKey: qk.releases, queryFn: fetchReleases, staleTime: 5 * 60_000 });
  const refresh = () => void queryClient.invalidateQueries({ queryKey: qk.releases });
  const check = useMutation({ mutationFn: checkReleases, onSuccess: refresh });
  const dismiss = useMutation({
    mutationFn: dismissRelease,
    onMutate: (sceneId) =>
      queryClient.setQueryData<typeof data>(qk.releases, (current) =>
        current ? { ...current, releases: current.releases.filter((r) => r.sceneId !== sceneId) } : current,
      ),
    onError: refresh,
    // Dismissed here is hidden from the scenes you don't have, too.
    onSettled: () => void queryClient.invalidateQueries({ queryKey: qk.wanted.all }),
  });

  if (!data?.configured) return null;
  const { releases, unlinked, checkedAt } = data;
  if (releases.length === 0 && unlinked.length === 0 && checkedAt) return null;

  return (
    <section className="mb-6 space-y-3 px-4 sm:px-0">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-bold tracking-[-0.01em]">
          New on StashDB
          {releases.length > 0 && <span className="ml-2 font-medium tabular-nums text-muted-foreground">{releases.length}</span>}
        </h2>
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          {checkedAt ? <span>Checked {timeAgo(checkedAt)}</span> : <span>Not checked yet</span>}
          {isOwner && (
            <button
              type="button"
              onClick={() => check.mutate()}
              disabled={check.isPending}
              title="Check StashDB now"
              className="flex items-center gap-1.5 rounded-full bg-secondary px-2.5 py-1 hover:bg-accent disabled:opacity-50"
            >
              {check.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
              Check now
            </button>
          )}
        </div>
      </div>

      {releases.length > 0 && <StashDbSceneReel scenes={releases} onHide={(sceneId) => dismiss.mutate(sceneId)} />}

      {unlinked.length > 0 && (
        <p className="text-xs text-muted-foreground">
          Not linked to StashDB yet, so not checked:{" "}
          {unlinked.map((entry, index) => (
            <span key={`${entry.kind}-${entry.id}`}>
              {index > 0 && ", "}
              {entry.kind === "performer" ? (
                <Link to="/performer/$performerId" params={{ performerId: String(entry.id) }} className="underline hover:text-foreground">
                  {entry.name}
                </Link>
              ) : (
                <Link to="/studio/$studioId" params={{ studioId: String(entry.id) }} className="underline hover:text-foreground">
                  {entry.name}
                </Link>
              )}
            </span>
          ))}
          . A performer links from the StashDB button on their page; a studio, when you sync one of its videos.
        </p>
      )}
    </section>
  );
}
