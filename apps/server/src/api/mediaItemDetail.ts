// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { and, asc, desc, eq, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import { type FastifyInstance } from "fastify";
import { db } from "../db/client.js";
import {
  mediaFiles,
  mediaItemEmbeddings,
  mediaItemPerformers,
  mediaItemTags,
  mediaItemTypes,
  mediaItems,
  playbackStates,
  studios,
  videoReadings,
} from "../db/schema.js";
import { decoyGate, itemReachable, visibleItems } from "../library/visibility.js";
import {
  fetchRelated,
  GALLERY_PREVIEW_LIMIT,
  itemColumnsFor,
  playbackColumns,
  playbackJoin,
  RELATED_LIMIT,
  withComputedFields,
  withPlayback,
} from "./mediaItemQueries.js";

import { profileId } from "../auth/profileContext.js";
import { backfillAudioCodec, needsAudioCodec } from "../media/audioCodecBackfill.js";
import { itemNote } from "../library/profileState.js";
import { aiEnabled, EMBED_MODEL } from "../ai/ollama.js";
import { vectorsReady } from "../ai/vectorStore.js";
import { tasteFor } from "../library/taste.js";
import { evenGainDb } from "../library/sceneReading.js";
import { logoCropFor } from "../library/logoDetect.js";
export async function mediaItemDetailRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Params: { id: string } }>("/api/media-items/:id", async (request, reply) => {
    const profile = profileId(request);
    const id = Number(request.params.id);
    const [item] = await db
      .select({
        ...itemColumnsFor(profile),
        ...playbackColumns,
        // The detail view is the only place these are shown, so the join
        // stays here rather than on every listing query.
        fileModifiedAt: mediaFiles.mtime,
        fileSizeBytes: mediaFiles.sizeBytes,
        // Prose, so detail only, like the file facts above.
        note: itemNote(profile, mediaItems.id),
      })
      .from(mediaItems)
      .innerJoin(mediaItemTypes, eq(mediaItems.itemTypeId, mediaItemTypes.id))
      .leftJoin(studios, eq(studios.id, mediaItems.studioId))
      .leftJoin(playbackStates, playbackJoin(profile))
      .leftJoin(mediaFiles, eq(mediaFiles.mediaItemId, mediaItems.id))
      // The decoy gets 404, not 403: "forbidden" would confirm that the id
      // is something real.
      .where(and(eq(mediaItems.id, id), eq(mediaItems.inScope, true), decoyGate(request)));
    if (!item) {
      reply.code(404);
      return { error: "Not found" };
    }
    // Videos scanned before the audio codec was recorded: find it out now,
    // so the playback check below judges the real file instead of a gap.
    if (item.itemType === "video" && needsAudioCodec(item.extraMetadata)) {
      const updated = await backfillAudioCodec(id);
      if (updated) item.extraMetadata = updated;
    }
    const related = await fetchRelated([id]);
    // Even volume (library/sceneReading.ts): the gain that brings this video
    // to the same loudness as the rest, from the sound scene reading already
    // read. Null until it has been, and the video then plays as it is.
    let gainDb: number | null = null;
    if (item.itemType === "video") {
      const [reading] = await db
        .select({ loudness: videoReadings.loudness })
        .from(videoReadings)
        .where(eq(videoReadings.mediaItemId, id));
      gainDb = evenGainDb(reading?.loudness);
    }
    // Hide logo (library/logoDetect.ts): the strip that holds the studio's
    // watermark, and whether it is cropped off. Null when none was found.
    const logoCrop = item.itemType === "video" ? await logoCropFor(id) : null;
    return { ...withPlayback(item, related), gainDb, logoCrop };
  });

  /**
   * Hide logo for one video: true or false is this video's own choice,
   * null follows its studio again. Shared by every profile, like the
   * details, so it is the owner's (auth/ownerRoutes.ts).
   */
  app.put<{ Params: { id: string }; Body: { hide?: unknown } | undefined }>(
    "/api/media-items/:id/hide-logo",
    async (request, reply) => {
      const id = Number(request.params.id);
      if (!Number.isInteger(id) || !(await itemReachable(request, id))) {
        reply.code(404);
        return { error: "Not found" };
      }
      const hide = request.body?.hide;
      if (hide !== true && hide !== false && hide !== null) {
        reply.code(400);
        return { error: "hide must be true, false or null" };
      }
      await db.update(mediaItems).set({ hideLogo: hide }).where(eq(mediaItems.id, id));
      return { logoCrop: await logoCropFor(id) };
    },
  );

  /**
   * The still images that live in the same folder as this item's file.
   *
   * A studio folder holds a scene and its gallery, so "same directory" is the
   * whole relationship — no new table, no manual linking, and moving the
   * folder keeps it intact because it was never stored anywhere.
   *
   * Compared as an exact directory string rather than a LIKE prefix: `_` and
   * `%` are wildcards and both are legal in a folder name, so a prefix match
   * would quietly pull in the wrong folder's photos.
   */
  app.get<{ Params: { id: string } }>("/api/media-items/:id/gallery", async (request, reply) => {
    const profile = profileId(request);
    const id = Number(request.params.id);
    // The strip names the folder's photos and the album, so it answers
    // exactly when the video itself would.
    if (!(await itemReachable(request, id))) {
      reply.code(404);
      return { error: "Not found" };
    }

    const [file] = await db
      .select({ path: mediaFiles.path })
      .from(mediaFiles)
      .where(eq(mediaFiles.mediaItemId, id));
    if (!file) return { albumId: null, total: 0, images: [] };

    const directory = file.path.slice(0, file.path.lastIndexOf("/"));
    if (!directory) return { albumId: null, total: 0, images: [] };

    const sameDirectoryPhotos = and(
      eq(mediaItemTypes.name, "photo"),
      visibleItems(profile),
      ne(mediaItems.id, id),
      // Beside the video, or one folder below it.
      //
      // The first pattern takes everything up to the last slash — the photo's
      // own directory. The second takes everything up to the second-to-last
      // slash — its parent — which is what matches the common layout where a
      // scene folder holds the video and an `Images/` subfolder holds the
      // stills. Without it those photos belong to no video at all, and the
      // strip under the player was empty for a whole library.
      //
      // Only one level down, not any depth: a prefix match would pull every
      // photo under a folder into the strip of a video that happens to sit at
      // its top, which for a library organised by performer is thousands.
      //
      // Both compared exactly rather than with LIKE, because `_` and `%` are
      // legal in folder names and a LIKE prefix would treat them as
      // wildcards — "Little Caprice/100%_Real" would match folders it has
      // nothing to do with.
      sql`(
        substring(${mediaFiles.path} from '^(.*)/[^/]*$') = ${directory}
        or substring(${mediaFiles.path} from '^(.*)/[^/]*/[^/]*$') = ${directory}
      )`
    );

    const rows = await db
      .select({
        id: mediaItems.id,
        title: mediaItems.title,
        thumbnailFile: mediaItems.thumbnailFile,
        path: mediaFiles.path,
      })
      .from(mediaItems)
      .innerJoin(mediaItemTypes, eq(mediaItems.itemTypeId, mediaItemTypes.id))
      .innerJoin(mediaFiles, eq(mediaFiles.mediaItemId, mediaItems.id))
      .where(sameDirectoryPhotos)
      // Filenames are the only stable order here — they're usually numbered.
      .orderBy(asc(mediaFiles.path))
      // A preview, not the set. This used to return every photo, so opening a
      // video put 121 <img> elements inside the modal. Albums have their own
      // page now, which is where a set that size belongs.
      .limit(GALLERY_PREVIEW_LIMIT + 1);

    // The album id lets the modal link through to the full gallery instead
    // of the strip being the only way to see 121 photos.
    //
    // The video's own albumId first, then the album its photos belong to.
    // The fallback matters for the subfolder layout: the album row is created
    // for the `Images/` directory and only its photos are linked to it, so the
    // video has no albumId of its own until a rescan — and until then "See all"
    // would be missing from a strip that is plainly showing an album.
    const [owner] = await db
      .select({ albumId: mediaItems.albumId })
      .from(mediaItems)
      .where(eq(mediaItems.id, id));

    let albumId = owner?.albumId ?? null;
    if (albumId === null && rows.length > 0) {
      const [fromPhotos] = await db
        .select({ albumId: mediaItems.albumId })
        .from(mediaItems)
        .where(and(eq(mediaItems.id, rows[0].id), isNotNull(mediaItems.albumId)));
      albumId = fromPhotos?.albumId ?? null;
    }

    // One extra row was fetched purely to answer "are there more?" without a
    // COUNT(*); only when there are does the real total get looked up.
    const hasMore = rows.length > GALLERY_PREVIEW_LIMIT;
    const images = hasMore ? rows.slice(0, GALLERY_PREVIEW_LIMIT) : rows;

    // Counted over the directory rather than the album, so the number is
    // right even for a video scanned before albums existed and left with no
    // album_id — the strip previews a folder, not a row in `albums`.
    let total = images.length;
    if (hasMore) {
      const [counted] = await db
        .select({ total: sql<number>`count(*)::int` })
        .from(mediaItems)
        .innerJoin(mediaItemTypes, eq(mediaItems.itemTypeId, mediaItemTypes.id))
        .innerJoin(mediaFiles, eq(mediaFiles.mediaItemId, mediaItems.id))
        .where(sameDirectoryPhotos);
      total = counted?.total ?? images.length;
    }

    return {
      albumId,
      total,
      images: images.map((row) => ({
        id: row.id,
        title: row.title,
        thumbnailFile: row.thumbnailFile,
      })),
    };
  });

  // "More like this".
  //
  // With AI on and a vector stored for this video (ai/embedQueue.ts), the
  // nearest videos by meaning: everything known about each video — title,
  // studio, cast, tags, chapters, description — weighed at once, so a scene
  // with the same story or style ranks high even with no tag in common.
  //
  // Otherwise, or with ?mode=rules (to compare the two), relatedness is
  // whatever the library already knows, in descending order of how much it
  // actually means:
  //
  //   1. the same performer — this library is organised by performer, so it's
  //      the strongest signal available and the one most likely to be what
  //      you'd want next;
  //   2. a shared tag, the user's own explicit grouping;
  //   3. folder siblings, which is nearly arbitrary but beats an empty row.
  //
  // Each tier only runs when the one before it returned nothing.
  app.get<{ Params: { id: string }; Querystring: { mode?: string } }>("/api/media-items/:id/related", async (request, reply) => {
    const profile = profileId(request);
    const id = Number(request.params.id);
    const useVectors = request.query.mode !== "rules" && aiEnabled() && vectorsReady();

    const [item] = await db
      .select()
      .from(mediaItems)
      .where(and(eq(mediaItems.id, id), eq(mediaItems.inScope, true), decoyGate(request)));
    if (!item) {
      reply.code(404);
      return { error: "Not found" };
    }

    const ownTagIds = (
      await db
        .select({ tagId: mediaItemTags.tagId })
        .from(mediaItemTags)
        .where(eq(mediaItemTags.mediaItemId, id))
    ).map((r) => r.tagId);

    const ownPerformerIds = (
      await db
        .select({ performerId: mediaItemPerformers.performerId })
        .from(mediaItemPerformers)
        .where(eq(mediaItemPerformers.mediaItemId, id))
    ).map((r) => r.performerId);

    const baseQuery = db
      .select(itemColumnsFor(profile))
      .from(mediaItems)
      .innerJoin(mediaItemTypes, eq(mediaItems.itemTypeId, mediaItemTypes.id))
      .leftJoin(studios, eq(studios.id, mediaItems.studioId));

    let rows: Awaited<ReturnType<typeof baseQuery.where>> = [];

    // Only vectors from the current model: during a model change, old and new
    // vectors live on different "maps" and comparing them means nothing.
    const [ownVector] = useVectors
      ? await db
          .select({ id: mediaItemEmbeddings.mediaItemId })
          .from(mediaItemEmbeddings)
          .where(and(eq(mediaItemEmbeddings.mediaItemId, id), eq(mediaItemEmbeddings.model, EMBED_MODEL)))
      : [];

    if (ownVector) {
      // A query of its own rather than baseQuery: drizzle's builders change in
      // place, and the embeddings join must not leak into the tiers below.
      // `<=>` is cosine distance, 0 for the same meaning; nearest first.
      rows = await db
        .select(itemColumnsFor(profile))
        .from(mediaItems)
        .innerJoin(mediaItemTypes, eq(mediaItems.itemTypeId, mediaItemTypes.id))
        .leftJoin(studios, eq(studios.id, mediaItems.studioId))
        .innerJoin(mediaItemEmbeddings, eq(mediaItemEmbeddings.mediaItemId, mediaItems.id))
        .where(
          and(
            ne(mediaItems.id, id),
            eq(mediaItemEmbeddings.model, EMBED_MODEL),
            visibleItems(profile)
          )
        )
        .orderBy(
          sql`${mediaItemEmbeddings.embedding} <=> (select e.embedding from media_item_embeddings e where e.media_item_id = ${id})`
        )
        .limit(RELATED_LIMIT);
    }

    if (rows.length === 0 && ownPerformerIds.length > 0) {
      // selectDistinct matters: a video sharing two performers with this one
      // would otherwise come back twice and use up two of the eight slots.
      const samePerformerIds = db
        .selectDistinct({ id: mediaItemPerformers.mediaItemId })
        .from(mediaItemPerformers)
        .where(inArray(mediaItemPerformers.performerId, ownPerformerIds));

      rows = await baseQuery
        .where(
          and(
            inArray(mediaItems.id, samePerformerIds),
            ne(mediaItems.id, id),
            ne(mediaItemTypes.name, "photo"),
            visibleItems(profile)
          )
        )
        .orderBy(desc(mediaItems.createdAt))
        .limit(RELATED_LIMIT);
    }

    if (rows.length === 0 && ownTagIds.length > 0) {
      const relatedIds = db
        .selectDistinct({ id: mediaItemTags.mediaItemId })
        .from(mediaItemTags)
        .where(inArray(mediaItemTags.tagId, ownTagIds));

      rows = await baseQuery
        .where(
          and(
            inArray(mediaItems.id, relatedIds),
            ne(mediaItems.id, id),
            visibleItems(profile)
          )
        )
        .orderBy(desc(mediaItems.createdAt))
        .limit(RELATED_LIMIT);
    }

    // Fall back on empty *results*, not just on an untagged item — an item
    // whose tags nobody else shares would otherwise get a blank row.
    if (rows.length === 0) {
      rows = await baseQuery
        .where(
          and(
            item.parentId === null
              ? isNull(mediaItems.parentId)
              : eq(mediaItems.parentId, item.parentId),
            ne(mediaItems.id, id),
            ne(mediaItemTypes.name, "folder"),
            ne(mediaItemTypes.name, "photo"),
            visibleItems(profile)
          )
        )
        .orderBy(desc(mediaItems.createdAt))
        .limit(RELATED_LIMIT);
    }

    // Nudged by your taste (library/taste.ts): still the videos most like
    // this one, but among close calls the one that's more your thing comes
    // first. Nothing changes until the taste engine knows you.
    const taste = await tasteFor(profile);
    if (taste.ready && rows.length > 1) {
      const place = new Map(rows.map((r, i) => [r.id, i / RELATED_LIMIT]));
      const keyOf = (id: number) => (place.get(id) ?? 1) - TASTE_NUDGE * (taste.scores.get(id) ?? 0);
      rows = [...rows].sort((a, b) => keyOf(a.id) - keyOf(b.id));
    }

    const related = await fetchRelated(rows.map((r) => r.id));
    return { items: rows.map((r) => withComputedFields(r, related)) };
  });
}

/** How far taste may move a video up "More like this", in rows: about three places. */
const TASTE_NUDGE = 0.35;
