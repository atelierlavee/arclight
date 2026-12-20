// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

/**
 * Sync library: rename approved videos' files to the names the app gives
 * them, then scan. Files change on disk only after the owner confirms the
 * review, so every way of starting a Sync (the settings button, ⇧S, the app
 * drawer) goes through `beginSync`, which shows that review when there is
 * anything to rename.
 */

export type PlannedRename = {
  fileId: number;
  itemId: number;
  title: string;
  thumbnailFile: string | null;
  from: string;
  to: string;
  error: string | null;
};

export type SyncPlan = {
  renames: PlannedRename[];
  /** Renames waiting for a drive that isn't plugged in. */
  offline: number;
  /** Those renames, old name to new: shown, but applied only once the drive is back. */
  waiting: PlannedRename[];
};

export type SyncDecision = { renameIds: number[]; keepIds: number[] };

export async function fetchSyncPlan(): Promise<SyncPlan> {
  const res = await fetch("/api/sync/plan");
  if (!res.ok) throw new Error(`Couldn't check file names: ${res.status}`);
  return res.json();
}

export async function startSync(decision: SyncDecision): Promise<{ id: number }> {
  const res = await fetch("/api/sync", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(decision),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? `Failed to start sync: ${res.status}`);
  }
  return res.json();
}

// The review is one sheet for the whole app, mounted in the shell, so a Sync
// started from a palette that has already closed can still ask. A request
// waits on the answer; asking again while one is open replaces it.
type Pending = { plan: SyncPlan; resolve: (decision: SyncDecision | null) => void };
let pending: Pending | null = null;
const listeners = new Set<() => void>();

export function subscribeSyncReview(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function currentSyncReview(): Pending | null {
  return pending;
}

function requestReview(plan: SyncPlan): Promise<SyncDecision | null> {
  pending?.resolve(null);
  return new Promise((resolve) => {
    pending = {
      plan,
      resolve: (decision) => {
        pending = null;
        listeners.forEach((l) => l());
        resolve(decision);
      },
    };
    listeners.forEach((l) => l());
  });
}

/**
 * Sync from start to the job id: checks the names, asks when there are
 * renames, then starts. Null when the review was cancelled.
 */
export async function beginSync(): Promise<{ id: number } | null> {
  const plan = await fetchSyncPlan();
  if (plan.renames.length === 0) return startSync({ renameIds: [], keepIds: [] });
  const decision = await requestReview(plan);
  if (!decision) return null;
  return startSync(decision);
}
