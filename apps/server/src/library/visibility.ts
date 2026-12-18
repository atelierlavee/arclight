// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { and, eq, inArray, isNull, not, sql, type SQL } from "drizzle-orm";
import type { FastifyRequest } from "fastify";
import { db } from "../db/client.js";
import { mediaItems, mediaItemTypes } from "../db/schema.js";

/**
 * The condition every list of media has to satisfy.
 *
 * Two things hide an item: a folder that is no longer being scanned
 * (`inScope`), and a file that has gone from disk (`missingSince`). They were
 * applied separately, and inconsistently — performers and studios filtered
 * missing items out, the main library grid and search did not, so the same
 * video was absent from one page and present with a red badge on another.
 *
 * A missing item is not deleted. It still exists, still holds its tags and
 * performers, and is still counted by library health — it simply stops
 * appearing in the places you browse, because there is nothing behind it to
 * play. The one screen that deliberately shows them is the missing-videos
 * manager, which asks for them by name rather than going through here.
 *
 * On top of that, the decoy profile sees nothing at all (`notDecoy`).
 */
export function visibleItems(profileId: number): SQL {
  return and(reachableItems(profileId), not(awaitingApproval()))!;
}

/**
 * Everything `visibleItems` checks except approval: what the inbox itself
 * lists, and what a by-id lookup from the inbox may open.
 */
export function reachableItems(profileId: number): SQL {
  // Non-null assertion is safe and deliberate: `and` only returns undefined
  // when given no defined conditions, and all of these are constants.
  return and(
    eq(mediaItems.inScope, true),
    isNull(mediaItems.missingSince),
    notDecoy(profileId),
  )!;
}

/**
 * A video the owner has not approved from the inbox yet.
 *
 * An import lands every video here, and nothing else in the app shows it
 * until it is approved (media_items.triaged_at set). Photos never pass
 * through the inbox, so they are not held back — gating on triaged_at alone
 * would hide every photo for good.
 */
export function awaitingApproval(): SQL {
  const videoTypeIds = db
    .select({ id: mediaItemTypes.id })
    .from(mediaItemTypes)
    .where(eq(mediaItemTypes.name, "video"));
  return and(isNull(mediaItems.triagedAt), inArray(mediaItems.itemTypeId, videoTypeIds))!;
}

/** Just the "file is still there" half, for queries that scope differently. */
export function notMissing(): SQL {
  return isNull(mediaItems.missingSince);
}

/**
 * Nothing at all for the decoy profile (see auth/decoy.ts), everything for
 * anyone else.
 *
 * Every list, count and by-id lookup passes through here, directly or via
 * `visibleItems`, so the decoy sees an empty library without each query
 * having to know about it. On its own it is the rule for history that
 * outlives a file (watch logs, fire marks) but must still be empty for the
 * decoy. Not correlated with any row, so Postgres runs it once per query,
 * not once per row.
 */
export function notDecoy(profileId: number): SQL {
  return sql`not exists (select 1 from profiles dp where dp.id = ${profileId} and dp.is_decoy)`;
}

/**
 * `visibleItems()` for hand-written SQL, against a `media_items` alias.
 *
 * The raw queries (storage, duplicates, performer network) used to spell the
 * rule out themselves, and each one that did had to remember every part of
 * it — the ones written before a part existed leaked what it hid. Routing
 * them through here means the next rule is added in one place.
 *
 * The alias is interpolated, not bound, so it is checked against a plain
 * identifier pattern rather than trusted.
 */
export function visibleItemsSql(alias: string, profileId: number): SQL {
  if (!/^[a-z_][a-z0-9_]*$/i.test(alias)) throw new Error(`Bad table alias: ${alias}`);
  return sql`(${sql.raw(
    `${alias}.in_scope = true and ${alias}.missing_since is null ` +
      `and not (${alias}.triaged_at is null and ${alias}.item_type_id in ` +
      `(select id from media_item_types where name = 'video'))`,
  )} and ${notDecoy(profileId)})`;
}

/**
 * The current profile's id for visibility purposes. A request with no
 * profile (a cast token's stream) gets -1: no profile has that id, so it is
 * not the decoy — the cast token itself is what scopes it.
 */
export function viewerProfile(request: FastifyRequest): number {
  return request.profile?.id ?? -1;
}

/**
 * The by-id half of the rule, to `and()` into a lookup:
 * `and(eq(mediaItems.id, id), decoyGate(request))`.
 *
 * Lists leave everything out for the decoy (see `visibleItems`), but an id is
 * guessable — they are sequential — so every by-id route has to ask this too,
 * or the decoy's empty library is a filter on the grid and nothing more.
 */
export function decoyGate(request: FastifyRequest): SQL {
  return notDecoy(viewerProfile(request));
}

/**
 * For routes that are about an item without selecting it (its fire marks, its
 * heatmap): false when it does not exist or this is the decoy, so the caller
 * answers 404 either way and the decoy cannot tell a real id from a missing one.
 */
export async function itemReachable(request: FastifyRequest, id: number): Promise<boolean> {
  if (!Number.isInteger(id)) return false;
  const [row] = await db
    .select({ id: mediaItems.id })
    .from(mediaItems)
    .where(and(eq(mediaItems.id, id), decoyGate(request)));
  return row !== undefined;
}
