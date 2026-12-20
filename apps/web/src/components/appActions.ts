// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useMemo } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAppearance } from "@/lib/appearance";
import { requestDiscreetOff, toggleFocusMode } from "@/lib/appEvents";
import { qk } from "@/lib/queryKeys";
import { followScan } from "@/lib/scanApi";
import { beginSync } from "@/lib/syncApi";
import { useToast } from "@/lib/toast";

/**
 * The app-wide actions that both the ⌘K palette and the app drawer offer.
 * One copy, so the two can't drift: a scan started from either reports the
 * same way, and discreet mode is switched off through the same check.
 */
export function useAppActions() {
  const { discreet, set } = useAppearance();
  const queryClient = useQueryClient();
  const { toast } = useToast();

  return useMemo(() => ({
    discreet,

    // Reported either way: whatever started it closes as soon as this runs,
    // so a scan that failed to start would otherwise just never happen.
    //
    // A Sync: when files need renaming, the shell's review sheet asks first,
    // the same as the settings button, so this never renames unseen.
    scan() {
      void beginSync()
        .then((started) => {
          if (!started) return null;
          toast({ title: "Sync started", variant: "info" });
          void queryClient.invalidateQueries({ queryKey: qk.scanLatest });
          return followScan(queryClient, started.id);
        })
        .then((job) => {
          if (job?.status === "failed") {
            toast({
              title: "Sync failed",
              description: job.error ?? undefined,
              variant: "error",
            });
          }
        })
        .catch((error: unknown) =>
          toast({
            title: "Couldn’t start a sync",
            description: error instanceof Error ? error.message : undefined,
            variant: "error",
          }),
        );
    },

    // On is instant; off goes through the same password or passkey check as
    // the shortcut, rather than being a way around it.
    toggleDiscreet() {
      if (discreet) requestDiscreetOff();
      else set({ discreet: true });
    },

    toggleFocus: toggleFocusMode,

    // The appearance panel listens for its own shortcut; this presses it.
    openAppearance() {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: ",", code: "Comma", ctrlKey: true, shiftKey: true }),
      );
    },
  }), [discreet, set, queryClient, toast]);
}
