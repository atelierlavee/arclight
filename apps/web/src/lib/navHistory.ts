// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useSyncExternalStore } from "react";
import type { RouterHistory } from "@tanstack/react-router";
import { desktop } from "@/lib/desktopBridge";

/**
 * Where you are in this tab's history, for the top bar's back and forward
 * arrows. The router numbers each entry (`__TSR_index`), which says whether
 * there is anything behind you; what lies ahead has to be remembered: the
 * furthest entry reached, until a new page is opened over it.
 *
 * Tracked once for the whole app (router.tsx), not by the arrows, because
 * every page mounts its own top bar and would forget on each navigation.
 */

export type HistoryReach = { canGoBack: boolean; canGoForward: boolean };

let index = 0;
let furthest = 0;
let reach: HistoryReach = { canGoBack: false, canGoForward: false };
const listeners = new Set<() => void>();

const indexOf = (state: unknown): number => {
  const value = (state as { __TSR_index?: unknown } | null)?.__TSR_index;
  return typeof value === "number" && value >= 0 ? value : 0;
};

function publish(): void {
  const next = { canGoBack: index > 0, canGoForward: furthest > index };
  if (next.canGoBack === reach.canGoBack && next.canGoForward === reach.canGoForward) return;
  reach = next;
  for (const listener of listeners) listener();
}

/** Starts following the router's history. Returns the unsubscribe. */
export function trackHistory(history: RouterHistory): () => void {
  index = indexOf(history.location.state);
  furthest = index;
  publish();
  return history.subscribe(({ location, action }) => {
    index = indexOf(location.state);
    // A new page cuts off whatever was ahead; moving back or forward keeps it.
    if (action.type === "PUSH" || action.type === "REPLACE") furthest = index;
    else furthest = Math.max(furthest, index);
    publish();
  });
}

export function useHistoryReach(): HistoryReach {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => reach,
    () => reach,
  );
}

/**
 * Whether the app runs without a browser's own back button: inside the Mac
 * app, or installed to a home screen.
 */
export function needsOwnHistoryButtons(): boolean {
  if (typeof window === "undefined") return false;
  if (desktop()) return true;
  return window.matchMedia?.("(display-mode: standalone)").matches ?? false;
}
