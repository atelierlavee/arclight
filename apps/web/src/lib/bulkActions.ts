// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

/** How a run over several items went. */
export type BulkResult = { ok: number; failed: number };

/**
 * One request per item, in a row rather than all at once: this points at a
 * self-hosted box, and forty parallel writes is a worse neighbour than forty
 * in a row. A dropped connection mid-run fails that item only.
 */
async function runPerItem(
  itemIds: number[],
  step: (id: number) => Promise<void>,
  onProgress: (done: number) => void,
): Promise<BulkResult> {
  const result: BulkResult = { ok: 0, failed: 0 };
  for (const [index, id] of itemIds.entries()) {
    try {
      await step(id);
      result.ok += 1;
    } catch {
      result.failed += 1;
    } finally {
      onProgress(index + 1);
    }
  }
  return result;
}

export function addItemsToCollection(
  itemIds: number[],
  collectionId: number,
  onProgress: (done: number) => void,
): Promise<BulkResult> {
  return runPerItem(
    itemIds,
    async (id) => {
      const res = await fetch(`/api/collections/${collectionId}/items`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mediaItemId: id }),
      });
      if (!res.ok) throw new Error(`Request failed: ${res.status}`);
    },
    onProgress,
  );
}

export function removeItemsFromCollection(
  itemIds: number[],
  collectionId: number,
  onProgress: (done: number) => void,
): Promise<BulkResult> {
  return runPerItem(
    itemIds,
    async (id) => {
      // The delete matches on (collection, item) and succeeds either way, so
      // an item that was never in the collection still ends as asked.
      const res = await fetch(`/api/collections/${collectionId}/items/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error(`Request failed: ${res.status}`);
    },
    onProgress,
  );
}
