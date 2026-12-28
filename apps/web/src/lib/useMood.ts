// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { setMood, type MoodsState } from "./tasteApi";
import { qk } from "./queryKeys";
import { useToast } from "./toast";

/**
 * After the moods change, everything that picks through the taste engine
 * picks again: Home's row, the surprise, what Settings shows, and Channels'
 * For you.
 */
export function refreshAfterMood(queryClient: QueryClient, state?: MoodsState): void {
  if (state) queryClient.setQueryData(qk.taste.moods, state);
  void queryClient.invalidateQueries({ queryKey: qk.taste.all });
  void queryClient.invalidateQueries({ queryKey: qk.channels.all });
}

/** Chooses tonight's mood (null: Any mood) until the next 6 am. */
export function useChooseMood() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationFn: (moodId: number | null) => setMood(moodId),
    onSuccess: (state) => refreshAfterMood(queryClient, state),
    onError: (err) =>
      toast({
        title: "Couldn't change the mood",
        description: err instanceof Error ? err.message : undefined,
        variant: "error",
      }),
  });
}
