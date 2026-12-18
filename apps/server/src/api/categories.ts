// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { and, asc, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { profileId } from "../auth/profileContext.js";
import { db } from "../db/client.js";
import { categories, mediaItems, mediaItemTypes } from "../db/schema.js";
import { visibleItems } from "../library/visibility.js";
import { kindCoverPath } from "../media/kindCovers.js";
import { streamFile } from "../media/streamer.js";

/**
 * Categories, read-only: the list Home's category posters and channels draw
 * from, and each one's cover. They come seeded with defaults; there is no
 * screen for changing them.
 */
export async function categoryRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/categories", async (request) => {
    const profile = profileId(request);
    const rows = await db.select().from(categories).orderBy(asc(categories.position), asc(categories.id));

    // Photos carry a `kind` too — the column defaults to "video" and nothing
    // ever changes it for them — so counting by kind alone reported every
    // still in the library as a video. Categories apply to videos only, which
    // is also how every listing query already treats them.
    const videosOnly = and(visibleItems(profile), eq(mediaItemTypes.name, "video"));

    const counts = await db
      .select({ kind: mediaItems.kind, total: sql<number>`count(*)::int` })
      .from(mediaItems)
      .innerJoin(mediaItemTypes, eq(mediaItemTypes.id, mediaItems.itemTypeId))
      .where(videosOnly)
      .groupBy(mediaItems.kind);
    const totalBySlug = new Map(counts.map((c) => [c.kind, c.total]));

    // Newest item per category, for the tile's fallback artwork. Same filter,
    // or a tile could show a still from an album as its cover.
    const newest = await db
      .select({ kind: mediaItems.kind, itemId: sql<number>`max(${mediaItems.id})` })
      .from(mediaItems)
      .innerJoin(mediaItemTypes, eq(mediaItemTypes.id, mediaItems.itemTypeId))
      .where(videosOnly)
      .groupBy(mediaItems.kind);
    const newestBySlug = new Map(newest.map((n) => [n.kind, n.itemId]));

    return {
      categories: rows.map((row) => ({
        id: row.id,
        slug: row.slug,
        label: row.label,
        position: row.position,
        total: totalBySlug.get(row.slug) ?? 0,
        representativeItemId: newestBySlug.get(row.slug) ?? null,
        // Folded into the URL so replacing a cover changes it, which lets the
        // response be cached hard.
        cover: row.coverFile ? `/api/categories/${row.slug}/cover?v=${row.coverFile}` : null,
        coverPositionX: row.coverPositionX,
        coverPositionY: row.coverPositionY,
        coverScale: row.coverScale,
      })),
    };
  });

  app.get<{ Params: { slug: string } }>(
    "/api/categories/:slug/cover",
    async (request, reply) => {
      const [category] = await db
        .select()
        .from(categories)
        .where(eq(categories.slug, request.params.slug));
      if (!category?.coverFile) {
        reply.code(404);
        return { error: "No cover" };
      }
      reply.header("Cache-Control", "private, max-age=31536000, immutable");
      await streamFile(reply, kindCoverPath(category.coverFile), "image/jpeg", undefined, false);
    }
  );
}
