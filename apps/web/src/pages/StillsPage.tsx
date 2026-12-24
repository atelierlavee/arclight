// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { PhotosSwitch } from "@/components/PhotosSwitch";
import { Link } from "@tanstack/react-router";
import { AppShell } from "@/components/AppShell";
import { PageBody } from "@/components/PageBody";
import { StillsWall } from "@/components/StillsWall";
import { fetchFavouriteStills } from "@/lib/stillsApi";
import { qk } from "@/lib/queryKeys";

/**
 * Favourite stills: every photo you've hearted, from every album, on one
 * wall. Gallery mode's home — the heart lives in the photo viewer.
 */
export function StillsPage() {
  return (
    <AppShell title="Photos" subtitle="The frames you couldn't let go of. Every photo you've hearted, on one wall." actions={<PhotosSwitch current="stills" />}>
      <PageBody>
        <StillsWall
          label="Favourite stills"
          queryKey={qk.stills.favourites}
          fetchPage={fetchFavouriteStills}
          empty={
            <div className="flex flex-col items-center gap-3 py-20 text-center">
              <p className="text-lg font-semibold">Nothing pinned to the wall yet.</p>
              <p className="max-w-sm text-sm text-muted-foreground">
                Open any photo in an{" "}
                <Link to="/albums" className="underline underline-offset-4 hover:text-foreground">
                  album
                </Link>{" "}
                and tap the heart. It lands here, ready for a slow, private slideshow.
              </p>
            </div>
          }
        />
      </PageBody>
    </AppShell>
  );
}
