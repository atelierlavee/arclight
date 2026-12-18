// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useSyncExternalStore } from "react";

/**
 * The best-bits session: a run through exact stretches of videos (chapters
 * you favourited, the parts you keep replaying) that plays itself. Started
 * from lib/bestBits.ts.
 *
 * The videos are the play queue, filled by whoever starts the session. What
 * the session adds on top is: cinema mode, always moving on to the next video
 * whatever the autoplay setting says, and playing only the chosen stretches.
 *
 * Kept in memory only: it ends when the player closes, and a reload is a
 * reasonable way to stop it too.
 */
export type LeanBackSession = {
  /** The stretches to play, by video, in order. A video with several plays each in turn before the session moves on. */
  clips: Record<number, { start: number; end: number }[]>;
};

let session: LeanBackSession | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function startLeanBack(next: LeanBackSession): void {
  session = next;
  emit();
}

export function endLeanBack(): void {
  if (session === null) return;
  session = null;
  emit();
}

export function useLeanBackSession(): LeanBackSession | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => session,
    () => null,
  );
}
