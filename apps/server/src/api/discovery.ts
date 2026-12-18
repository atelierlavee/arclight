// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { and, desc, eq, gt, inArray, isNull, ne, sql } from "drizzle-orm";
import { type FastifyInstance } from "fastify";
import { db } from "../db/client.js";
import { mediaItemTypes, mediaItems, playbackStates, studios } from "../db/schema.js";
import { visibleItems } from "../library/visibility.js";
import {
  fetchRelated,
  HERO_LIMIT,
  itemColumnsFor,
  playbackColumns,
  playbackJoin,
  RELATED_LIMIT,
  WATCHED_PERCENT,
  withPlayback,
} from "./mediaItemQueries.js";
import { getHeroSettings } from "./settings.js";

import { profileId } from "../auth/profileContext.js";
import { itemFavoriteFilter } from "../library/profileState.js";
export async function discoveryRoutes(app: FastifyInstance): Promise<void> {
  // Resolves the hero setting into actual items, so the homepage doesn't have
  // to know how the setting is shaped.
  app.get("/api/hero-items", async (request) => {
    const profile = profileId(request);
    const hero = await getHeroSettings();

    const base = db
      .select({ ...itemColumnsFor(profile), ...playbackColumns })
      .from(mediaItems)
      .innerJoin(mediaItemTypes, eq(mediaItems.itemTypeId, mediaItemTypes.id))
      .leftJoin(studios, eq(studios.id, mediaItems.studioId))
      .leftJoin(playbackStates, playbackJoin(profile));

    let rows;
    if (hero.source === "manual") {
      if (hero.itemIds.length === 0) return { items: [] };
      const found = await base.where(
        and(
          eq(mediaItemTypes.name, "video"),
          visibleItems(profile),
          inArray(mediaItems.id, hero.itemIds)
        )
      );
      // Shuffled each time: the home page opens on the first, so every
      // visit gets one of your picks rather than always the same one.
      rows = found
        .map((row) => ({ row, key: Math.random() }))
        .sort((a, b) => a.key - b.key)
        .map(({ row }) => row);
    } else if (hero.source === "favorites") {
      rows = await base
        .where(
          and(
            eq(mediaItemTypes.name, "video"),
            visibleItems(profile),
            itemFavoriteFilter(profile, mediaItems.id)
          )
        )
        .orderBy(desc(mediaItems.createdAt))
        .limit(HERO_LIMIT);
    } else if (hero.source === "random") {
      // A different one each visit: the homepage asks again on every load.
      rows = await base
        .where(and(eq(mediaItemTypes.name, "video"), visibleItems(profile)))
        .orderBy(sql`random()`)
        .limit(HERO_LIMIT);
    } else {
      rows = await base
        .where(
          // Through visibleItems(profile) like the other two sources: spelling the
          // rule out here is how "recent" once put items on the homepage hero
          // that the rest of the app had left out.
          and(eq(mediaItemTypes.name, "video"), visibleItems(profile))
        )
        .orderBy(desc(mediaItems.createdAt))
        .limit(HERO_LIMIT);
    }

    const related = await fetchRelated(rows.map((r) => r.id));
    return {
      items: rows.map((r) => ({
        ...withPlayback(r, related),
      })),
    };
  });

  // Backs the "Continue Watching" row — anything with real progress that
  // isn't essentially finished, most recently watched first.
  app.get("/api/continue-watching", async (request) => {
    const profile = profileId(request);
    const rows = await db
      .select({ ...itemColumnsFor(profile), ...playbackColumns })
      .from(playbackStates)
      .innerJoin(mediaItems, and(eq(mediaItems.id, playbackStates.mediaItemId), eq(playbackStates.profileId, profile)))
      .innerJoin(mediaItemTypes, eq(mediaItems.itemTypeId, mediaItemTypes.id))
      .leftJoin(studios, eq(studios.id, mediaItems.studioId))
      .where(
        and(
          gt(playbackStates.positionSeconds, 15),
          visibleItems(profile),
          // Finished videos drop out of the row rather than sitting at the
          // front of it forever. A video with no known duration is kept —
          // better a stale entry than silently hiding something.
          isNull(playbackStates.completedAt),
          sql`(${mediaItems.durationSeconds} is null or ${playbackStates.positionSeconds} * 100 < ${mediaItems.durationSeconds} * ${WATCHED_PERCENT})`
        )
      )
      .orderBy(desc(playbackStates.updatedAt))
      .limit(RELATED_LIMIT);

    const related = await fetchRelated(rows.map((r) => r.id));
    return {
      items: rows.map((r) => ({
        ...withPlayback(r, related),
      })),
    };
  });

  app.get<{ Querystring: { seed?: string } }>("/api/daily-pick", async (request) => {
    const profile = profileId(request);
    const today = new Date();
    const defaultSeed = today.getFullYear() * 10000 + (today.getMonth() + 1) * 100 + today.getDate();
    const seed = request.query.seed ? Number(request.query.seed) || defaultSeed : defaultSeed;

    const baseQuery = db
      .select({ ...itemColumnsFor(profile), ...playbackColumns })
      .from(mediaItems)
      .innerJoin(mediaItemTypes, eq(mediaItems.itemTypeId, mediaItemTypes.id))
      .leftJoin(studios, eq(studios.id, mediaItems.studioId))
      .leftJoin(playbackStates, playbackJoin(profile));

    // Prefer unwatched, fall back to any video if the pool is empty.
    let [row] = await baseQuery
      .where(
        and(
          visibleItems(profile),
          ne(mediaItemTypes.name, "photo"),
          ne(mediaItemTypes.name, "folder"),
          isNull(playbackStates.completedAt),
        )
      )
      .orderBy(sql`md5(${mediaItems.id}::text || ${String(seed)})`)
      .limit(1);

    if (!row) {
      [row] = await baseQuery
        .where(
          and(
            visibleItems(profile),
            ne(mediaItemTypes.name, "photo"),
            ne(mediaItemTypes.name, "folder"),
          )
        )
        .orderBy(sql`md5(${mediaItems.id}::text || ${String(seed)})`)
        .limit(1);
    }

    if (!row) return { item: null };

    const related = await fetchRelated([row.id]);
    return { item: withPlayback(row, related) };
  });

}
