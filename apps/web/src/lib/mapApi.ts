// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import type { MapPoint, MapRegion } from "@/components/map/mapView";

/** The library map (server: library/map.ts, api/map.ts). */
export type MapLayout = {
  ready: boolean;
  building: boolean;
  builtAt: string | null;
  source: "vectors" | "details" | null;
  canEdit?: boolean;
  points: MapPoint[];
  regions: MapRegion[];
};

export type MapHighlight = {
  matches: { kind: "muse" | "tag" | "studio"; id: number; name: string }[];
  match: { kind: "muse" | "tag" | "studio"; id: number; name: string } | null;
  ids: number[];
};

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) throw new Error(`Request failed: ${res.status}`);
  return res.json() as Promise<T>;
}

export async function fetchMap(): Promise<MapLayout> {
  return json(await fetch("/api/map"));
}

export async function fetchMapHighlight(q: string): Promise<MapHighlight> {
  return json(await fetch(`/api/map/highlight?q=${encodeURIComponent(q)}`));
}

export async function renameRegion(id: number, name: string | null): Promise<{ id: number; name: string }> {
  return json(
    await fetch(`/api/map/regions/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    }),
  );
}

export async function rebuildMap(): Promise<void> {
  await json(await fetch("/api/map/rebuild", { method: "POST" }));
}
