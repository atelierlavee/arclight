// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { qk } from "./queryKeys";

/** One press of the fire button: "this is hot", at a moment in the video. */
export type FireMark = { id: number; positionSeconds: number; createdAt: string };

async function fetchFireMarks(itemId: number): Promise<FireMark[]> {
  const res = await fetch(`/api/media-items/${itemId}/fire-marks`);
  if (!res.ok) return [];
  return ((await res.json()) as { marks: FireMark[] }).marks;
}

export function useFireMarks(itemId: number, enabled: boolean) {
  return useQuery({
    queryKey: qk.fireMarks(itemId),
    queryFn: () => fetchFireMarks(itemId),
    enabled,
    staleTime: 60_000,
  });
}

/**
 * Adding and undoing a mark. The new mark is drawn on the bar straight away
 * (optimistically) — the button is pressed in the moment, and a strip that
 * lit up a beat later would feel like the press didn't land.
 */
export function useFireMarkMutations(itemId: number) {
  const queryClient = useQueryClient();
  const key = qk.fireMarks(itemId);

  const add = useMutation({
    mutationFn: async (positionSeconds: number): Promise<FireMark | null> => {
      const res = await fetch(`/api/media-items/${itemId}/fire-marks`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ positionSeconds }),
      });
      if (!res.ok) throw new Error(`Could not mark it: ${res.status}`);
      const mark = (await res.json()) as FireMark;
      return mark.id == null ? null : mark;
    },
    onMutate: async (positionSeconds) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<FireMark[]>(key);
      const pending: FireMark = { id: -Date.now(), positionSeconds: Math.floor(positionSeconds), createdAt: new Date().toISOString() };
      queryClient.setQueryData<FireMark[]>(key, (marks = []) => [...marks, pending]);
      return { previous };
    },
    onError: (_error, _position, context) => {
      if (context?.previous) queryClient.setQueryData(key, context.previous);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: key });
      void queryClient.invalidateQueries({ queryKey: qk.bestBits });
    },
  });

  const undo = useMutation({
    mutationFn: async (markId: number) => {
      const res = await fetch(`/api/fire-marks/${markId}`, { method: "DELETE" });
      if (!res.ok && res.status !== 404) throw new Error(`Could not undo: ${res.status}`);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: key });
      void queryClient.invalidateQueries({ queryKey: qk.bestBits });
    },
  });

  return { add, undo };
}

/**
 * Fire marks as a density curve over the same buckets the replay heatmap
 * uses, so the two can share one strip. Each mark spreads into its
 * neighbours, so a cluster reads as one swell rather than a comb of spikes.
 */
export function fireDensity(marks: { positionSeconds: number }[], duration: number, buckets = 50): number[] {
  const out = new Array<number>(buckets).fill(0);
  if (!(duration > 0)) return out;
  for (const mark of marks) {
    const centre = Math.min(buckets - 1, Math.max(0, Math.floor((mark.positionSeconds / duration) * buckets)));
    for (let offset = -2; offset <= 2; offset++) {
      const i = centre + offset;
      if (i >= 0 && i < buckets) out[i] += [0.25, 0.6, 1, 0.6, 0.25][offset + 2];
    }
  }
  return out;
}
