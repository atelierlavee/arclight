// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { fetchPerformerWanted, type PerformerWanted as Wanted } from "@/lib/missingScenesApi";
import { dismissRelease } from "@/lib/releasesApi";
import { useIsOwner } from "@/lib/profile";
import { qk } from "@/lib/queryKeys";
import { StashDbSceneReel } from "./StashDbSceneReel";

/**
 * The performer's StashDB scenes that aren't in the library, from every
 * studio: what to look for next.
 * Nothing at all when StashDB isn't set up or every such scene is here; for
 * the owner, a line saying how to link someone who isn't linked yet.
 *
 * `bare` drops the section heading, for when it is a tab of the videos
 * section that already says what it is.
 */
export function PerformerWanted({ performerId, bare = false }: { performerId: number; bare?: boolean }) {
  const queryClient = useQueryClient();
  const isOwner = useIsOwner();
  const key = qk.wanted.performer(performerId);
  // The first visit can fetch the whole catalogue from StashDB, so it is kept
  // a while rather than asked for again on every return to the page.
  const { data } = useQuery({ queryKey: key, queryFn: () => fetchPerformerWanted(performerId), staleTime: 10 * 60_000 });
  const hide = useMutation({
    mutationFn: dismissRelease,
    onMutate: (sceneId) =>
      queryClient.setQueryData<Wanted>(key, (current) =>
        current ? { ...current, missing: current.missing.filter((scene) => scene.sceneId !== sceneId) } : current,
      ),
    onError: () => void queryClient.invalidateQueries({ queryKey: key }),
    // Hidden here is hidden everywhere this profile sees StashDB scenes.
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: qk.wanted.library });
      void queryClient.invalidateQueries({ queryKey: qk.releases });
    },
  });

  if (!data?.configured) return null;
  if (!data.linked) {
    if (!isOwner) return null;
    return (
      <p className="text-center text-sm text-muted-foreground">
        Link them to StashDB with the button at the top to see the scenes you don't have yet.
      </p>
    );
  }
  if (data.missing.length === 0) return null;

  const count = data.missing.length;
  const reel = (
    <StashDbSceneReel
      scenes={data.missing}
      onHide={(sceneId) => hide.mutate(sceneId)}
      hideLabel="Hide (have it, or not interested)"
      bleed={!bare}
      grid={bare}
    />
  );
  if (bare) {
    return (
      <div className="space-y-6">
        <p className="text-center text-sm text-muted-foreground">
          <span className="font-semibold tabular-nums text-primary">{count.toLocaleString()}</span>{" "}
          {count === 1 ? "scene" : "scenes"} on StashDB you don't have, from every studio.{" "}
          <Link to="/wanted" className="inline-flex items-center gap-1 font-medium text-foreground hover:text-primary">
            Everyone you're missing <ArrowRight className="size-3.5" />
          </Link>
        </p>
        {reel}
      </div>
    );
  }
  return (
    <section className="space-y-8">
      <div className="space-y-3 text-center">
        <p className="flex items-center justify-center gap-3 text-xs font-semibold uppercase tracking-[0.3em] text-primary">
          <span className="h-px w-8 bg-primary/60" />
          Wanted
          <span className="h-px w-8 bg-primary/60" />
        </p>
        <h2 className="text-2xl font-black tracking-tight md:text-3xl">
          <span className="tabular-nums text-primary">{count.toLocaleString()}</span>{" "}
          {count === 1 ? "scene" : "scenes"} you don't have
        </h2>
        <p className="text-sm text-muted-foreground">
          From every studio.{" "}
          <Link to="/wanted" className="inline-flex items-center gap-1 font-medium text-foreground hover:text-primary">
            Everyone you're missing <ArrowRight className="size-3.5" />
          </Link>
        </p>
      </div>
      {reel}
    </section>
  );
}
