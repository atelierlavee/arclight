// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useQuery, type QueryClient } from "@tanstack/react-query";
import { qk } from "@/lib/queryKeys";

/**
 * What the cover apps keep (the notes typed, the weather city), on the
 * server (library/disguise.ts), so the cover is the same wherever the decoy
 * or the panic key opens it. Nothing of the real app is read or written.
 */
export type CoverNote = { id: string; title: string; body: string; updated: number };
/** `notes` null: never written, so the starter notes show. */
export type CoverData = { notes: CoverNote[] | null; city: string | null };

async function fetchCover(): Promise<CoverData> {
  const res = await fetch("/api/cover");
  if (!res.ok) throw new Error(`Request failed: ${res.status}`);
  return res.json();
}

export function useCoverData() {
  return useQuery({ queryKey: qk.cover, queryFn: fetchCover, staleTime: Infinity, retry: false });
}

/** Saves, and keeps the loaded copy in step so reopening the cover shows the latest. */
export async function saveCover(patch: Partial<CoverData>, queryClient?: QueryClient): Promise<void> {
  queryClient?.setQueryData<CoverData>(qk.cover, (current) => ({ notes: null, city: null, ...current, ...patch }));
  await fetch("/api/cover", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  }).catch(() => {
    // A failed save is not worth an error on a cover; the next edit retries.
  });
}
