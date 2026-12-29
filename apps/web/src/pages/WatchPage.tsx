// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { getRouteApi, useLocation } from "@tanstack/react-router";
import { AppShell } from "@/components/AppShell";
import { MediaPlayer } from "@/components/MediaPlayer";

const routeApi = getRouteApi("/watch/$itemId");

export function WatchPage() {
  const { itemId } = routeApi.useParams();
  const { autoplay = false, resume = false, t } = routeApi.useSearch();
  const id = Number(itemId);
  // Read from the address as one: its parts reach the route a render apart,
  // and a new visit with the old time would jump to the wrong place.
  const location = useLocation();
  const visit = {
    key: location.state.__TSR_key,
    itemId: Number(location.pathname.split("/").at(-1)),
    at: Number((location.search as { t?: unknown }).t) || null,
  };

  return (
    // No page title: the video fills the screen from the very top, under the
    // transparent header, and the masthead over its foot carries the name.
    <AppShell>
      <MediaPlayer
        itemId={id}
        autoPlay={autoplay}
        resume={resume}
        startAt={t}
        visit={visit}
        onClose={() => window.history.back()}
      />
    </AppShell>
  );
}
