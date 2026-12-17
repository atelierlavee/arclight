// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { and, asc, desc, eq, inArray, or, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../db/client.js";
import { albums, mediaFiles, mediaItemPerformers, mediaItems, mediaItemTypes } from "../db/schema.js";
import { visibleItems } from "../library/visibility.js";
import { itemFavoriteFilter, itemIsFavorite } from "../library/profileState.js";
import { profileId } from "../auth/profileContext.js";
import { parseId, parsePage } from "./mediaItemQueries.js";

/** Photos per page; a still is small, so a page fills a wide wall. */
const PAGE_SIZE = 60;

/**
 * Gallery mode's two photo walls.
 *
 * Favourite stills: every photo this profile has hearted, across all albums.
 * A photo is a media item, so the heart is the same profile_item_state flag a
 * video's favourite uses — set through PATCH /api/media-items/:id — and needs
 * nothing new stored. There is no "favourited at" time, so the wall runs
 * newest photo first.
 *
 * A performer's photos: worked out, never tagged. An album belongs to a
 * performer when its folder credits them (albums.performer_id) or when the
 * video sharing its folder has them in its cast — the scene and its stills
 * are one thing, so whoever is in the scene is in the stills.
 *
 * Both go through visibleItems for the photos *and*, for the performer wall,
 * for the video whose cast is borrowed: a vault video must not lend its cast
 * to its stills while the vault is locked, or the wall would say who is in
 * a hidden scene.
 */
export async function stillsRoutes(app: FastifyInstance): Promise<void> {
  const photoColumns = (profile: number) => ({
    id: mediaItems.id,
    title: mediaItems.title,
    thumbnailFile: mediaItems.thumbnailFile,
    albumId: mediaItems.albumId,
    albumTitle: albums.title,
    isFavorite: itemIsFavorite(profile, mediaItems.id),
  });

  app.get<{ Querystring: { page?: string } }>("/api/stills", async (request, reply) => {
    const profile = profileId(request);
    const page = parsePage(request.query.page);
    if (page === null) {
      reply.code(400);
      return { error: "page must be a positive whole number" };
    }
    const rows = await db
      .select(photoColumns(profile))
      .from(mediaItems)
      .innerJoin(mediaItemTypes, eq(mediaItems.itemTypeId, mediaItemTypes.id))
      .leftJoin(albums, eq(albums.id, mediaItems.albumId))
      .where(
        and(eq(mediaItemTypes.name, "photo"), visibleItems(profile), itemFavoriteFilter(profile, mediaItems.id)),
      )
      .orderBy(desc(mediaItems.createdAt), desc(mediaItems.id))
      .limit(PAGE_SIZE + 1)
      .offset((page - 1) * PAGE_SIZE);
    return pageOf(rows, page);
  });

  app.get<{ Params: { id: string }; Querystring: { page?: string } }>(
    "/api/performers/:id/photos",
    async (request, reply) => {
      const profile = profileId(request);
      const performerId = parseId(request.params.id);
      const page = parsePage(request.query.page);
      if (performerId === null) {
        reply.code(404);
        return { error: "Not found" };
      }
      if (page === null) {
        reply.code(400);
        return { error: "page must be a positive whole number" };
      }

      const videoType = db
        .select({ id: mediaItemTypes.id })
        .from(mediaItemTypes)
        .where(eq(mediaItemTypes.name, "video"));
      // Albums whose scene credits the performer: a visible video in the
      // album with them in its cast.
      const castAlbums = db
        .selectDistinct({ id: mediaItems.albumId })
        .from(mediaItems)
        .innerJoin(mediaItemPerformers, eq(mediaItemPerformers.mediaItemId, mediaItems.id))
        .where(
          and(
            eq(mediaItemPerformers.performerId, performerId),
            inArray(mediaItems.itemTypeId, videoType),
            sql`${mediaItems.albumId} is not null`,
            visibleItems(profile),
          ),
        );

      const rows = await db
        .select(photoColumns(profile))
        .from(mediaItems)
        .innerJoin(mediaItemTypes, eq(mediaItems.itemTypeId, mediaItemTypes.id))
        .innerJoin(albums, eq(albums.id, mediaItems.albumId))
        .innerJoin(mediaFiles, eq(mediaFiles.mediaItemId, mediaItems.id))
        .where(
          and(
            eq(mediaItemTypes.name, "photo"),
            visibleItems(profile),
            or(eq(albums.performerId, performerId), inArray(albums.id, castAlbums)),
          ),
        )
        // Album by album, and within one in file order — filenames are
        // usually numbered, the same order the album page uses.
        .orderBy(asc(albums.title), asc(albums.id), asc(mediaFiles.path))
        .limit(PAGE_SIZE + 1)
        .offset((page - 1) * PAGE_SIZE);
      return pageOf(rows, page);
    },
  );
}

function pageOf<T>(rows: T[], page: number) {
  const hasMore = rows.length > PAGE_SIZE;
  return { photos: hasMore ? rows.slice(0, PAGE_SIZE) : rows, page, pageSize: PAGE_SIZE, hasMore };
}
