// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { StillsWall } from "@/components/StillsWall";
import { fetchPerformerPhotos } from "@/lib/stillsApi";
import { qk } from "@/lib/queryKeys";

/**
 * Every photo of one performer, gathered from the albums of their scenes —
 * worked out from who is in each album's video, so nothing needs tagging.
 * Renders nothing until there is at least one.
 */
export function PerformerPhotos({ performerId, name }: { performerId: number; name: string }) {
  return (
    <div className="mx-auto max-w-6xl">
      <StillsWall
        label={`Photos of ${name}`}
        queryKey={qk.stills.performer(performerId)}
        fetchPage={(page) => fetchPerformerPhotos(performerId, page)}
        empty={null}
        heading={
          <div className="mb-4">
            <h2 className="text-xl font-semibold tracking-tight sm:text-2xl">Photos</h2>
            <p className="sensitive mt-1 text-sm text-muted-foreground">
              Every still of {name}, from every scene. Frame by frame, all of it yours.
            </p>
          </div>
        }
      />
    </div>
  );
}
