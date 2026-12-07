// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { foldBulkUploads } from "./feed";

const studio = (id: number) => ({ id, name: `Studio ${id}` });
const at = (hour: number) => new Date(Date.UTC(2026, 0, 1, hour)).toISOString();
const post = (id: number, studioId: number | null, hour: number) => ({
  id,
  createdAt: at(hour),
  because: { studio: studioId === null ? null : studio(studioId) },
});

describe("foldBulkUploads", () => {
  it("folds three or more from one studio at once into one entry where the first was", () => {
    const items = [post(1, null, 5), post(2, 7, 4), post(3, 8, 4), post(4, 7, 4), post(5, 7, 3)];
    const entries = foldBulkUploads(items);
    expect(entries.map((e) => e.key)).toEqual(["post-1", "bulk-2", "post-3"]);
    const bulk = entries[1];
    expect(bulk.kind === "bulk" && bulk.items.map((i) => i.id)).toEqual([2, 4, 5]);
  });

  it("leaves two alone, and keeps uploads hours apart separate", () => {
    const items = [post(1, 7, 10), post(2, 7, 10), post(3, 7, 1), post(4, 7, 1)];
    expect(foldBulkUploads(items).every((e) => e.kind === "post")).toBe(true);
  });

  it("unfolds a group that was opened", () => {
    const items = [post(1, 7, 4), post(2, 7, 4), post(3, 7, 4)];
    expect(foldBulkUploads(items, new Set(["bulk-1"])).map((e) => e.key)).toEqual([
      "post-1",
      "post-2",
      "post-3",
    ]);
  });
});
