// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { and, eq, sql, type SQL, type SQLWrapper } from "drizzle-orm";
import { db } from "../db/client.js";
import { mediaItems, mediaItemTypes, profileItemState, profilePerformerState } from "../db/schema.js";

/**
 * Per-profile favourite / rating / watch later / note, as SQL fragments.
 *
 * These used to be columns on media_items and performers, so every query
 * just selected them. They now live in profile_item_state and
 * profile_performer_state, one row per (profile, thing) that profile has
 * touched. Correlated lookups rather than LEFT JOINs because they drop into
 * the dozens of existing selects, wheres and order-bys without restructuring
 * any of them; each is a primary-key probe, so the cost per row is one index
 * lookup.
 *
 * `item` is the column (or raw SQL, for hand-written queries against an
 * alias) holding the media item id the state is about.
 */
type ItemRef = SQLWrapper;

export function itemIsFavorite(profileId: number, item: ItemRef): SQL<boolean> {
  return sql<boolean>`coalesce((select pis.is_favorite from profile_item_state pis where pis.profile_id = ${profileId} and pis.media_item_id = ${item}), false)`.mapWith(
    Boolean,
  );
}

/** 1–5, or null for "not rated" — the same contract the column had. */
export function itemRating(profileId: number, item: ItemRef): SQL<number | null> {
  return sql<number | null>`(select pis.rating from profile_item_state pis where pis.profile_id = ${profileId} and pis.media_item_id = ${item})`.mapWith(
    (value: unknown) => (value === null || value === undefined ? null : Number(value)),
  );
}

/** How many times this profile has counted the item; 0 when it never has. */
export function itemOCount(profileId: number, item: ItemRef): SQL<number> {
  return sql<number>`coalesce((select pis.o_count from profile_item_state pis where pis.profile_id = ${profileId} and pis.media_item_id = ${item}), 0)`.mapWith(
    Number,
  );
}

/** When this profile put the item on Watch Later, or null when it is not on it. */
export function itemWatchLaterAt(profileId: number, item: ItemRef): SQL<Date | null> {
  return sql<Date | null>`(select pis.watch_later_at from profile_item_state pis where pis.profile_id = ${profileId} and pis.media_item_id = ${item})`.mapWith(
    profileItemState.watchLaterAt,
  );
}

/** As a filter: on this profile's Watch Later list. */
export function itemWatchLaterFilter(profileId: number, item: ItemRef): SQL {
  return sql`exists (select 1 from profile_item_state pis where pis.profile_id = ${profileId} and pis.media_item_id = ${item} and pis.watch_later_at is not null)`;
}

/** As a filter — cheaper to read than `itemIsFavorite(...) = true`. */
export function itemFavoriteFilter(profileId: number, item: ItemRef): SQL {
  return sql`exists (select 1 from profile_item_state pis where pis.profile_id = ${profileId} and pis.media_item_id = ${item} and pis.is_favorite)`;
}

type ItemStatePatch = {
  isFavorite?: boolean;
  rating?: number | null;
  watchLaterAt?: Date | null;
  note?: string | null;
};

/**
 * On a video, a heart and five stars are the same thing, so the two can
 * never disagree: hearting is rating 5, un-hearting clears the rating, and
 * any rating sets the heart to whether it is 5. When both arrive together
 * (an undo restoring what was there) the rating wins, since it carries
 * more. Both columns are kept so every reader of either still works.
 *
 * Photos have no stars, only the heart, so their patch passes through
 * untouched — as does anything that isn't a heart or a rating.
 */
export async function heartIsFiveStars(mediaItemId: number, patch: ItemStatePatch): Promise<ItemStatePatch> {
  if (patch.isFavorite === undefined && patch.rating === undefined) return patch;
  const [video] = await db
    .select({ id: mediaItems.id })
    .from(mediaItems)
    .innerJoin(mediaItemTypes, eq(mediaItemTypes.id, mediaItems.itemTypeId))
    .where(and(eq(mediaItems.id, mediaItemId), eq(mediaItemTypes.name, "video")));
  if (!video) return patch;
  if (patch.rating !== undefined) return { ...patch, isFavorite: patch.rating === 5 };
  return { ...patch, rating: patch.isFavorite ? 5 : null };
}

/**
 * Writes part of one profile's state for one item, creating the row if it
 * is the first thing this profile has done with it. Only the fields given
 * change; an upsert so two quick clicks cannot race into a duplicate key.
 *
 * Every write of a heart or a rating comes through here, so this is where a
 * video's heart and five stars are kept in step (heartIsFiveStars).
 */
export async function setItemState(
  profileId: number,
  mediaItemId: number,
  patch: ItemStatePatch,
): Promise<void> {
  if (Object.keys(patch).length === 0) return;
  const next = await heartIsFiveStars(mediaItemId, patch);
  await db
    .insert(profileItemState)
    .values({ profileId, mediaItemId, ...next })
    .onConflictDoUpdate({
      target: [profileItemState.profileId, profileItemState.mediaItemId],
      set: next,
    });
}

/** The longest note kept, in characters. Generous: it is a notepad, not a tweet. */
export const NOTE_MAX_LENGTH = 10_000;

/**
 * Reads a note from a request body: a string (trimmed, empty becomes null)
 * or null. Anything else, or a note past the limit, is an error message.
 */
export function parseNote(value: unknown): { ok: true; note: string | null } | { ok: false; error: string } {
  if (value === null) return { ok: true, note: null };
  if (typeof value !== "string") return { ok: false, error: "note must be a string or null" };
  const trimmed = value.trim();
  if (trimmed.length > NOTE_MAX_LENGTH) {
    return { ok: false, error: `note must be at most ${NOTE_MAX_LENGTH} characters` };
  }
  return { ok: true, note: trimmed || null };
}

/** This profile's note on an item, or null. */
export function itemNote(profileId: number, item: ItemRef): SQL<string | null> {
  return sql<string | null>`(select pis.note from profile_item_state pis where pis.profile_id = ${profileId} and pis.media_item_id = ${item})`;
}

/** As a search condition: this profile's note on the item contains the pattern. */
export function itemNoteMatches(profileId: number, item: ItemRef, pattern: string): SQL {
  return sql`exists (select 1 from profile_item_state pis where pis.profile_id = ${profileId} and pis.media_item_id = ${item} and pis.note ilike ${pattern})`;
}

/**
 * Writes this profile's private note on a performer, creating the row if
 * the profile has never touched them. An upsert for the same reason as
 * setItemState: two quick saves cannot race into a duplicate key.
 */
export async function setPerformerNote(profileId: number, performerId: number, note: string | null): Promise<void> {
  await db
    .insert(profilePerformerState)
    .values({ profileId, performerId, note })
    .onConflictDoUpdate({
      target: [profilePerformerState.profileId, profilePerformerState.performerId],
      set: { note },
    });
}

/** As a search condition: this profile's note on the performer contains the pattern. */
export function performerNoteMatches(profileId: number, performer: ItemRef, pattern: string): SQL {
  return sql`exists (select 1 from profile_performer_state pps where pps.profile_id = ${profileId} and pps.performer_id = ${performer} and pps.note ilike ${pattern})`;
}

/** One item's state for one profile, defaults when it has never been touched. */
export async function readItemState(
  profileId: number,
  mediaItemId: number,
): Promise<{ isFavorite: boolean; rating: number | null }> {
  const [row] = await db
    .select()
    .from(profileItemState)
    .where(and(eq(profileItemState.profileId, profileId), eq(profileItemState.mediaItemId, mediaItemId)));
  return {
    isFavorite: row?.isFavorite ?? false,
    rating: row?.rating ?? null,
  };
}
