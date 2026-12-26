// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, RefreshCw } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { LibraryMap } from "@/components/map/LibraryMap";
import { PageScope } from "@/lib/appearance";
import { fetchMap, rebuildMap } from "@/lib/mapApi";
import { qk } from "@/lib/queryKeys";
import { readRecent } from "@/lib/recent";

/**
 * The library map (components/map/): every scene on one map, alike ones
 * together. `focus` centres it on one video; otherwise it opens on the last
 * one you played, ringed as "you are here".
 */
export function MapPage({ focus }: { focus?: number }) {
  const queryClient = useQueryClient();
  const { data, isLoading, isError } = useQuery({
    queryKey: qk.map.layout,
    queryFn: fetchMap,
    // While it is being drawn, look again every few seconds.
    refetchInterval: (query) => (query.state.data?.building ? 4000 : false),
  });
  const redraw = useMutation({
    mutationFn: rebuildMap,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: qk.map.layout }),
  });
  const here = focus ?? readRecent("played")[0]?.id ?? null;

  const subtitle =
    data?.ready && data.points.length > 0
      ? `${data.points.length} scenes in ${data.regions.length} regions · where your desires live, side by side`
      : undefined;

  return (
    <PageScope name="map">
      <AppShell
        title="Map"
        subtitle={subtitle}
        actions={
          data?.ready && data.canEdit ? (
            <button
              type="button"
              onClick={() => redraw.mutate()}
              disabled={data.building || redraw.isPending}
              title={data.builtAt ? `Drawn ${new Date(data.builtAt).toLocaleString()}` : undefined}
              className="inline-flex min-h-9 items-center gap-2 text-sm text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50"
            >
              {data.building ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
              {data.building ? "Redrawing…" : "Redraw"}
            </button>
          ) : null
        }
      >
        <div className="h-[calc(100dvh-9rem)] min-h-[420px] px-0 md:px-4">
          {isLoading ? (
            <div className="skeleton h-full w-full rounded-xl" />
          ) : isError ? (
            <p className="p-6 text-sm text-muted-foreground">Couldn&rsquo;t load the map.</p>
          ) : data && data.ready && data.points.length > 0 ? (
            <div className="h-full overflow-hidden rounded-xl border border-border">
              <LibraryMap layout={data} hereId={here} />
            </div>
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-border p-8 text-center">
              {data?.building ? (
                <>
                  <Loader2 className="size-6 animate-spin text-primary" />
                  <p className="text-lg font-semibold">Drawing your map…</p>
                  <p className="max-w-md text-sm text-muted-foreground">Every scene finding its place beside the ones most like it.</p>
                </>
              ) : (
                <>
                  <p className="text-lg font-semibold">No map yet</p>
                  <p className="max-w-md text-sm text-muted-foreground">
                    It draws itself in the background a few minutes after the app starts, while nothing is playing.
                  </p>
                  {data?.canEdit === true && (
                    <button
                      type="button"
                      onClick={() => redraw.mutate()}
                      disabled={redraw.isPending}
                      className="mt-2 inline-flex min-h-10 items-center gap-2 rounded-md border border-border px-4 text-sm hover:bg-accent disabled:opacity-50"
                    >
                      Draw it now
                    </button>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </AppShell>
    </PageScope>
  );
}
