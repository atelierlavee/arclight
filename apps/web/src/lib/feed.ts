// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

/** "Alice", "Alice and Bea", "Alice, Bea and 2 others". */
export function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  const others = names.length - 2;
  return `${names[0]}, ${names[1]} and ${others} other${others === 1 ? "" : "s"}`;
}

/**
 * Whether an item arrived since the viewer last opened the feed. Nothing is
 * marked on a first visit: with no last visit, everything would be "new",
 * which says nothing.
 */
export function arrivedSince(createdAt: string, lastSeen: number | null): boolean {
  return lastSeen !== null && new Date(createdAt).getTime() > lastSeen;
}

/** The least a studio has to add at once for its videos to fold into one post. */
export const BULK_MIN = 3;
/** How close together their arrivals have to be to count as one upload. */
export const BULK_WINDOW_MS = 2 * 60 * 60 * 1000;

type Bulkable = {
  id: number;
  createdAt: string;
  because: { studio: { id: number; name: string } | null };
};

/** One row of the feed: a post, or a studio's upload folded into one. */
export type FeedEntry<T extends Bulkable> =
  | { kind: "post"; key: string; item: T }
  | { kind: "bulk"; key: string; studio: { id: number; name: string }; items: T[] };

/**
 * Folds a studio's bulk upload into one entry, so eight scenes added in one
 * go don't bury everyone else. Videos from the same followed studio that
 * arrived within a couple of hours of each other count as one upload, wherever
 * they fall in the list; the group sits where its first video would have. Any
 * run smaller than BULK_MIN stays as separate posts, and so does a group whose
 * key is in `expanded`.
 */
export function foldBulkUploads<T extends Bulkable>(
  items: T[],
  expanded: ReadonlySet<string> = new Set(),
): FeedEntry<T>[] {
  // Each item's upload: the first item of its studio within the window.
  const uploadOf = new Map<number, T>();
  const members = new Map<T, T[]>();
  const open = new Map<number, T[]>(); // studio id → its uploads so far
  for (const item of items) {
    const studio = item.because.studio;
    if (!studio) continue;
    const at = new Date(item.createdAt).getTime();
    const uploads = open.get(studio.id) ?? [];
    const upload = uploads.find(
      (first) => Math.abs(new Date(first.createdAt).getTime() - at) <= BULK_WINDOW_MS,
    );
    if (upload) {
      uploadOf.set(item.id, upload);
      members.get(upload)!.push(item);
    } else {
      uploads.push(item);
      open.set(studio.id, uploads);
      uploadOf.set(item.id, item);
      members.set(item, [item]);
    }
  }

  const entries: FeedEntry<T>[] = [];
  for (const item of items) {
    const upload = uploadOf.get(item.id);
    const group = upload ? members.get(upload)! : null;
    const key = `bulk-${item.id}`;
    if (!group || group.length < BULK_MIN || expanded.has(`bulk-${upload!.id}`)) {
      entries.push({ kind: "post", key: `post-${item.id}`, item });
    } else if (upload === item) {
      entries.push({ kind: "bulk", key, studio: item.because.studio!, items: group });
    }
  }
  return entries;
}
