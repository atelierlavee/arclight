// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import { and, asc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { db } from "../db/client.js";
import {
  mediaItemMarkers,
  mediaItemPerformers,
  mediaItemTags,
  mediaItemTypes,
  mediaItems,
  performers,
  studios,
  tags,
} from "../db/schema.js";

/**
 * What a video "says" to the embedding model: one sentence built from what
 * the library knows about it, which embed() turns into its vector.
 *
 * Only library-wide facts go in — title, studio, performers, tags, chapters,
 * description. Notes, ratings and watch history belong to one profile, and
 * every profile shares a video's vector, so letting them in would carry one
 * profile's private data into what another profile (or the decoy) is shown.
 */

/**
 * nomic-embed-text was trained with a task prefix on every input: stored
 * documents get "search_document: ", queries "search_query: ". Leaving it off
 * still works, but matches less well.
 */
export const DOCUMENT_PREFIX = "search_document: ";

/** A long description would drown out the title, cast and tags beside it. */
const MAX_DESCRIPTION_CHARS = 1000;

/**
 * The videos worth embedding: approved into the library, file present, in a
 * folder still scanned. Inbox videos are left out on purpose — they are about
 * to be synced, renamed and tagged, so a vector made now would be redone
 * almost at once. They are picked up when they are approved.
 */
export async function embeddableVideoIds(): Promise<number[]> {
  const rows = await db
    .select({ id: mediaItems.id })
    .from(mediaItems)
    .innerJoin(mediaItemTypes, eq(mediaItemTypes.id, mediaItems.itemTypeId))
    .where(
      and(
        eq(mediaItemTypes.name, "video"),
        isNotNull(mediaItems.triagedAt),
        isNull(mediaItems.missingSince),
        eq(mediaItems.inScope, true),
      ),
    )
    .orderBy(asc(mediaItems.id));
  return rows.map((r) => r.id);
}

/** Groups `rows` by `key` into a map of id → values, keeping their order. */
function groupBy<R>(rows: R[], key: (r: R) => number, value: (r: R) => string): Map<number, string[]> {
  const out = new Map<number, string[]>();
  for (const row of rows) {
    const list = out.get(key(row)) ?? [];
    list.push(value(row));
    out.set(key(row), list);
  }
  return out;
}

/** Drops blanks and repeats, keeping the first of each. */
function distinct(values: string[]): string[] {
  const seen = new Set<string>();
  return values
    .map((v) => v.trim())
    .filter((v) => v && !seen.has(v.toLowerCase()) && seen.add(v.toLowerCase()));
}

/**
 * The sentence for each of `ids`, keyed by id. Parts the video has nothing
 * for are left out rather than written as "none", which would make every
 * bare video look alike.
 *
 * Lists are sorted, so the same facts always make the same sentence — and
 * so the same hash — whatever order the database returns them in.
 */
export async function sceneTexts(ids: number[]): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  if (ids.length === 0) return out;

  const items = await db
    .select({
      id: mediaItems.id,
      title: mediaItems.title,
      description: mediaItems.description,
      studioId: mediaItems.studioId,
    })
    .from(mediaItems)
    .where(inArray(mediaItems.id, ids));

  // Every studio, for its name and its network (the studio above it). A few
  // hundred rows at most; cheaper than walking parents one query at a time.
  const studioRows = await db
    .select({ id: studios.id, name: studios.name, parentId: studios.parentId })
    .from(studios);
  const studioById = new Map(studioRows.map((s) => [s.id, s]));

  const performerRows = await db
    .select({ mediaItemId: mediaItemPerformers.mediaItemId, name: performers.name })
    .from(mediaItemPerformers)
    .innerJoin(performers, eq(performers.id, mediaItemPerformers.performerId))
    .where(inArray(mediaItemPerformers.mediaItemId, ids))
    .orderBy(asc(performers.name));

  const tagRows = await db
    .select({ mediaItemId: mediaItemTags.mediaItemId, name: tags.name })
    .from(mediaItemTags)
    .innerJoin(tags, eq(tags.id, mediaItemTags.tagId))
    .where(inArray(mediaItemTags.mediaItemId, ids))
    .orderBy(asc(tags.name));

  // In playback order: the chapters read as the story of the scene.
  const chapterRows = await db
    .select({ mediaItemId: mediaItemMarkers.mediaItemId, title: mediaItemMarkers.title })
    .from(mediaItemMarkers)
    .where(inArray(mediaItemMarkers.mediaItemId, ids))
    .orderBy(asc(mediaItemMarkers.startSeconds));

  const performersOf = groupBy(performerRows, (r) => r.mediaItemId, (r) => r.name);
  const tagsOf = groupBy(tagRows, (r) => r.mediaItemId, (r) => r.name);
  const chaptersOf = groupBy(chapterRows, (r) => r.mediaItemId, (r) => r.title);

  for (const item of items) {
    const parts: string[] = [`${item.title.trim()}.`];

    const studio = item.studioId ? studioById.get(item.studioId) : undefined;
    if (studio) {
      const network = studio.parentId ? studioById.get(studio.parentId) : undefined;
      parts.push(`Studio: ${studio.name}${network ? ` (${network.name})` : ""}.`);
    }

    const cast = distinct(performersOf.get(item.id) ?? []);
    if (cast.length) parts.push(`Performers: ${cast.join(", ")}.`);

    const tagNames = distinct(tagsOf.get(item.id) ?? []);
    if (tagNames.length) parts.push(`Tags: ${tagNames.join(", ")}.`);

    const chapters = distinct(chaptersOf.get(item.id) ?? []);
    if (chapters.length) parts.push(`Chapters: ${chapters.join(", ")}.`);

    const description = item.description?.replace(/\s+/g, " ").trim();
    if (description) {
      const cut =
        description.length > MAX_DESCRIPTION_CHARS
          ? `${description.slice(0, MAX_DESCRIPTION_CHARS).replace(/\s+\S*$/, "")}…`
          : description;
      parts.push(`About: ${cut}`);
    }

    out.set(item.id, DOCUMENT_PREFIX + parts.join(" "));
  }
  return out;
}

/**
 * A short fingerprint of a sentence, stored as source_hash beside its vector.
 * When a video's facts change, its sentence does, and so does this: that is
 * how the queue knows which vectors are stale without keeping the text.
 */
export function hashText(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 16);
}
