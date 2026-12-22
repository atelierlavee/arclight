// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { and, eq, inArray, ne, or, sql, type SQL } from "drizzle-orm";
import { db } from "../db/client.js";
import {
  albums,
  mediaFiles,
  mediaItemPerformers,
  mediaItems,
  mediaItemTypes,
  photoEmbeddings,
  videoFrameEmbeddings,
} from "../db/schema.js";
import { visibleItems, visibleItemsSql } from "../library/visibility.js";
import { ensureScrubSprite } from "../media/scrubSprite.js";
import { performersIn, words } from "./ask/names.js";
import { embedText, IMAGE_MODEL } from "./clip.js";

/**
 * Visual search: photos and moments in videos that show what the words
 * describe, ranked by CLIP (ai/clip.ts) over the index ai/imageQueue.ts
 * builds.
 *
 * Names first, then pixels. CLIP knows "in the shower" but not who is in
 * it, so performer names in the query are found first (ask/names.ts) and
 * narrow the search to their videos and photos; only the rest of the words
 * go to CLIP. A query that is nothing but a name is left to the ordinary
 * search, which answers it better.
 *
 * Everything goes through visibleItems, so the inbox, hidden videos and the
 * decoy profile see only what they would anywhere else.
 */

/** CLIP's word-to-picture scores are low; below this nothing is a match. */
const MIN_SIMILARITY = 0.2;
/** Results further than this behind the best one are noise. */
const MAX_BEHIND_BEST = 0.06;
export const PHOTO_LIMIT = 8;
export const MOMENT_LIMIT = 5;
/** Frames read before keeping the best per video. */
const FRAME_CANDIDATES = 120;

/** Words that ask for a kind of result rather than describe a picture. */
const FILLER = new Set(["show", "me", "find", "photo", "photos", "pic", "pics", "picture", "pictures", "video", "videos", "clip", "clips", "scene", "scenes", "moment", "moments", "of", "with", "featuring", "where"]);

export type PhotoHit = { id: number; title: string; albumId: number | null; albumTitle: string | null; similarity: number };

export type FrameTile = { url: string; x: number; y: number; width: number; height: number };

export type MomentHit = {
  id: number;
  title: string;
  /** The second the frame shows. */
  atSeconds: number;
  similarity: number;
  /** The frame, as a cell of the video's seek-bar sprite. */
  frame: FrameTile | null;
};

export type VisualResults = { photos: PhotoHit[]; moments: MomentHit[] };

/** The query split into the performers it names and the picture it describes. */
export async function splitQuery(query: string): Promise<{ performerIds: number[]; describe: string }> {
  const mentioned = await performersIn(query);
  let text = ` ${words(query)} `;
  for (const p of mentioned) text = text.replace(` ${words(p.name)} `, " ");
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  // Filler only at the edges: "with" inside "woman with red hair" stays.
  while (tokens.length && FILLER.has(tokens[0])) tokens.shift();
  while (tokens.length && FILLER.has(tokens.at(-1)!)) tokens.pop();
  return { performerIds: mentioned.map((p) => p.id), describe: tokens.join(" ") };
}

export async function visualSearch(
  query: string,
  profile: number,
  limits: { photos?: number; moments?: number } = {},
): Promise<VisualResults> {
  const { performerIds, describe } = await splitQuery(query);
  if (describe.length < 2) return { photos: [], moments: [] };
  const vector = await embedText(describe);
  const [photos, moments] = await Promise.all([
    nearestPhotos(vector, profile, performerIds, limits.photos ?? PHOTO_LIMIT),
    nearestMoments(vector, profile, performerIds, limits.moments ?? MOMENT_LIMIT),
  ]);
  return { photos, moments };
}

/**
 * Runs a nearest-neighbour query with pgvector's iterative index scan, so a
 * filter (one performer, hidden videos) can't leave the index short of
 * matches. Older pgvector lacks the setting; then it runs without it.
 */
async function nearest<T>(run: (tx: Pick<typeof db, "select">) => Promise<T>): Promise<T> {
  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`set local hnsw.iterative_scan = relaxed_order`);
      return run(tx);
    });
  } catch (err) {
    if (/iterative_scan/.test(String(err))) return run(db);
    throw err;
  }
}

function closeEnough<T extends { similarity: number }>(rows: T[]): T[] {
  const best = rows[0]?.similarity ?? 0;
  return rows.filter((r) => r.similarity >= MIN_SIMILARITY && r.similarity >= best - MAX_BEHIND_BEST);
}

/** Photos in an album credited to one of these performers, or whose scene has them in its cast. */
function photosOf(performerIds: number[], profile: number): SQL {
  const castAlbums = db
    .selectDistinct({ id: sql<number>`v.album_id` })
    .from(sql`media_items v`)
    .innerJoin(mediaItemPerformers, sql`${mediaItemPerformers.mediaItemId} = v.id`)
    .where(
      and(
        inArray(mediaItemPerformers.performerId, performerIds),
        sql`v.album_id is not null`,
        sql`v.item_type_id = (select id from media_item_types where name = 'video')`,
        // A video the library doesn't show must not lend its cast to stills.
        visibleItemsSql("v", profile),
      ),
    );
  return or(inArray(albums.performerId, performerIds), inArray(mediaItems.albumId, castAlbums))!;
}

async function nearestPhotos(vector: number[], profile: number, performerIds: number[], limit: number): Promise<PhotoHit[]> {
  const target = sql`${JSON.stringify(vector)}::vector`;
  const similarity = sql<number>`(1 - (${photoEmbeddings.embedding} <=> ${target}))::float8`;
  const rows = await nearest((tx) =>
    tx
      .select({ id: mediaItems.id, title: mediaItems.title, albumId: mediaItems.albumId, albumTitle: albums.title, similarity })
      .from(photoEmbeddings)
      .innerJoin(mediaItems, eq(mediaItems.id, photoEmbeddings.mediaItemId))
      .leftJoin(albums, eq(albums.id, mediaItems.albumId))
      .where(
        and(
          eq(photoEmbeddings.model, IMAGE_MODEL),
          visibleItems(profile),
          performerIds.length ? photosOf(performerIds, profile) : undefined,
        ),
      )
      .orderBy(sql`${photoEmbeddings.embedding} <=> ${target}`)
      .limit(limit * 3),
  );
  return closeEnough(rows).slice(0, limit);
}

async function nearestMoments(vector: number[], profile: number, performerIds: number[], limit: number): Promise<MomentHit[]> {
  const target = sql`${JSON.stringify(vector)}::vector`;
  const similarity = sql<number>`(1 - (${videoFrameEmbeddings.embedding} <=> ${target}))::float8`;
  const frames = await nearest((tx) =>
    tx
      .select({ id: mediaItems.id, title: mediaItems.title, atSeconds: videoFrameEmbeddings.atSeconds, similarity })
      .from(videoFrameEmbeddings)
      .innerJoin(mediaItems, eq(mediaItems.id, videoFrameEmbeddings.mediaItemId))
      .where(
        and(
          eq(videoFrameEmbeddings.model, IMAGE_MODEL),
          visibleItems(profile),
          performerIds.length
            ? inArray(
                mediaItems.id,
                db
                  .select({ id: mediaItemPerformers.mediaItemId })
                  .from(mediaItemPerformers)
                  .where(inArray(mediaItemPerformers.performerId, performerIds)),
              )
            : undefined,
        ),
      )
      .orderBy(sql`${videoFrameEmbeddings.embedding} <=> ${target}`)
      .limit(FRAME_CANDIDATES),
  );
  // The best moment per video: five videos beat five shots of one scene.
  const best = new Map<number, (typeof frames)[number]>();
  for (const f of frames) if (!best.has(f.id)) best.set(f.id, f);
  const kept = closeEnough([...best.values()]).slice(0, limit);
  const tiles = await frameTiles(kept.map((k) => ({ id: k.id, at: k.atSeconds })));
  return kept.map((k) => ({ ...k, frame: tiles.get(`${k.id}:${k.atSeconds}`) ?? null }));
}

/** Where each moment's frame sits in its video's sprite, for the client to show. */
async function frameTiles(moments: { id: number; at: number }[]): Promise<Map<string, FrameTile>> {
  const out = new Map<string, FrameTile>();
  if (!moments.length) return out;
  const files = await db
    .select({ id: mediaItems.id, path: mediaFiles.path, contentHash: mediaFiles.contentHash, durationSeconds: mediaItems.durationSeconds })
    .from(mediaItems)
    .innerJoin(mediaFiles, eq(mediaFiles.mediaItemId, mediaItems.id))
    .where(inArray(mediaItems.id, moments.map((m) => m.id)));
  const fileOf = new Map(files.map((f) => [f.id, f]));
  for (const m of moments) {
    const f = fileOf.get(m.id);
    if (!f?.durationSeconds) continue;
    // Already built when the video was indexed, so this only reads its .json.
    const info = await ensureScrubSprite(f.path, f.id, f.contentHash, f.durationSeconds);
    if (!info || info === "offline") continue;
    const index = Math.min(info.count - 1, Math.max(0, Math.floor(m.at / info.interval)));
    out.set(`${m.id}:${m.at}`, {
      url: `/api/media-items/${m.id}/scrub.jpg?v=${f.contentHash ?? "nohash"}`,
      x: (index % info.columns) * info.tileWidth,
      y: Math.floor(index / info.columns) * info.tileHeight,
      width: info.tileWidth,
      height: info.tileHeight,
    });
  }
  return out;
}

/** Photos that look like this one, from other albums (the lightbox's More like this). */
export async function similarPhotos(photoId: number, profile: number, limit = 12): Promise<PhotoHit[]> {
  const [own] = await db
    .select({ albumId: mediaItems.albumId })
    .from(photoEmbeddings)
    .innerJoin(mediaItems, eq(mediaItems.id, photoEmbeddings.mediaItemId))
    .where(and(eq(photoEmbeddings.mediaItemId, photoId), eq(photoEmbeddings.model, IMAGE_MODEL), visibleItems(profile)));
  if (!own) return [];
  const target = sql`(select e.embedding from photo_embeddings e where e.media_item_id = ${photoId})`;
  const similarity = sql<number>`(1 - (${photoEmbeddings.embedding} <=> ${target}))::float8`;
  return nearest((tx) =>
    tx
      .select({ id: mediaItems.id, title: mediaItems.title, albumId: mediaItems.albumId, albumTitle: albums.title, similarity })
      .from(photoEmbeddings)
      .innerJoin(mediaItems, eq(mediaItems.id, photoEmbeddings.mediaItemId))
      .leftJoin(albums, eq(albums.id, mediaItems.albumId))
      .where(
        and(
          eq(photoEmbeddings.model, IMAGE_MODEL),
          ne(mediaItems.id, photoId),
          // Its own album is a click away already; the point is elsewhere.
          own.albumId !== null ? sql`${mediaItems.albumId} is distinct from ${own.albumId}` : undefined,
          visibleItems(profile),
        ),
      )
      .orderBy(sql`${photoEmbeddings.embedding} <=> ${target}`)
      .limit(limit),
  );
}

/**
 * Photos and moments by id, for a reopened Ask answer: only what this
 * profile can still see, in the order given.
 */
export async function visualByIds(
  photoIds: number[],
  momentRefs: { id: number; at: number }[],
  profile: number,
): Promise<VisualResults> {
  const photoRows = photoIds.length
    ? await db
        .select({ id: mediaItems.id, title: mediaItems.title, albumId: mediaItems.albumId, albumTitle: albums.title })
        .from(mediaItems)
        .innerJoin(mediaItemTypes, eq(mediaItems.itemTypeId, mediaItemTypes.id))
        .leftJoin(albums, eq(albums.id, mediaItems.albumId))
        .where(and(inArray(mediaItems.id, photoIds), eq(mediaItemTypes.name, "photo"), visibleItems(profile)))
    : [];
  const videoRows = momentRefs.length
    ? await db
        .select({ id: mediaItems.id, title: mediaItems.title })
        .from(mediaItems)
        .where(and(inArray(mediaItems.id, momentRefs.map((m) => m.id)), visibleItems(profile)))
    : [];
  const photoById = new Map(photoRows.map((p) => [p.id, p]));
  const titleOf = new Map(videoRows.map((v) => [v.id, v.title]));
  const visible = momentRefs.filter((m) => titleOf.has(m.id));
  const tiles = await frameTiles(visible);
  return {
    photos: photoIds.flatMap((id) => (photoById.has(id) ? [{ ...photoById.get(id)!, similarity: 0 }] : [])),
    moments: visible.map((m) => ({
      id: m.id,
      title: titleOf.get(m.id)!,
      atSeconds: m.at,
      similarity: 0,
      frame: tiles.get(`${m.id}:${m.at}`) ?? null,
    })),
  };
}
