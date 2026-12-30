// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { readFile } from "node:fs/promises";
import { and, asc, eq, inArray, ne, or, sql, type SQL } from "drizzle-orm";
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
import { cutsByVideo, outsideCuts, touchesCut } from "../library/cuts.js";
import { visibleItems, visibleItemsSql } from "../library/visibility.js";
import { ensureChapterFrame } from "../media/chapterFrame.js";
import { ensureScrubSprite, spriteLayout } from "../media/scrubSprite.js";
import { performersIn, words } from "./ask/names.js";
import { embedImages, embedText, IMAGE_MODEL } from "./clip.js";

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
  const best = await bestFramePerVideo(vector, profile, performerIds, FRAME_CANDIDATES);
  return withTiles(closeEnough(best).slice(0, limit));
}

type FrameHit = Omit<MomentHit, "frame">;

/**
 * The closest frame of each video to a vector, closest first. The best
 * moment per video: five videos beat five shots of one scene. Never a part
 * the profile cut: the player would skip it and show another shot.
 */
async function bestFramePerVideo(
  vector: number[],
  profile: number,
  performerIds: number[],
  candidates: number,
  exceptVideo?: number,
): Promise<FrameHit[]> {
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
          outsideCuts(profile, videoFrameEmbeddings.mediaItemId, videoFrameEmbeddings.atSeconds),
          exceptVideo === undefined ? undefined : ne(mediaItems.id, exceptVideo),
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
      .limit(candidates),
  );
  // The index's relaxed order is only nearly sorted.
  frames.sort((a, b) => b.similarity - a.similarity);
  const best = new Map<number, FrameHit>();
  for (const f of frames) if (!best.has(f.id)) best.set(f.id, f);
  return [...best.values()];
}

async function withTiles(kept: FrameHit[]): Promise<MomentHit[]> {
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

// ── From a picture: a paused frame, or a photo ──────────────────────────────

/** Videos shown for one moment. */
export const SIMILAR_MOMENT_LIMIT = 24;
/** Frames read for them: one scene can hold dozens of look-alikes. */
const SIMILAR_CANDIDATES = 600;
const MATCHING_PHOTO_LIMIT = 12;
/**
 * Picture-to-picture scores run far higher than words-to-picture ones. Under
 * this a photo and a frame are alike rather than the same moment, and the
 * app says "closest".
 */
const SAME_MOMENT_SIMILARITY = 0.85;

/** Why there is nothing to show, for the player or the photo viewer to say. */
export type NoMatch = "notIndexed" | "noVideo" | "noPhotos" | "nothing";

/** The video and its first file, or null when this profile can't see it. */
async function videoSource(id: number, profile: number) {
  const [row] = await db
    .select({
      id: mediaItems.id,
      albumId: mediaItems.albumId,
      durationSeconds: mediaItems.durationSeconds,
      path: mediaFiles.path,
      contentHash: mediaFiles.contentHash,
    })
    .from(mediaItems)
    .innerJoin(mediaItemTypes, eq(mediaItemTypes.id, mediaItems.itemTypeId))
    .leftJoin(mediaFiles, eq(mediaFiles.mediaItemId, mediaItems.id))
    .where(and(eq(mediaItems.id, id), eq(mediaItemTypes.name, "video"), visibleItems(profile)))
    .orderBy(asc(mediaFiles.id))
    .limit(1);
  return row ?? null;
}

type VideoSource = NonNullable<Awaited<ReturnType<typeof videoSource>>>;

/** Vectors for exact seconds of a video; null where the frame can't be read. */
async function embedSeconds(video: VideoSource, seconds: number[]): Promise<(number[] | null)[]> {
  const file = video.path;
  if (file === null) return seconds.map(() => null);
  const buffers = await Promise.all(
    seconds.map(async (at) => {
      const frame = await ensureChapterFrame(file, video.id, video.contentHash, at);
      return frame ? readFile(frame).catch(() => null) : null;
    }),
  );
  const present = buffers.flatMap((buffer, i) => (buffer ? [{ buffer, i }] : []));
  const out: (number[] | null)[] = seconds.map(() => null);
  if (!present.length) return out;
  const vectors = await embedImages(present.map(({ buffer }) => ({ buffer })));
  present.forEach(({ i }, k) => (out[i] = vectors[k]));
  return out;
}

/**
 * What the picture shows at a second of a video: the exact frame when the
 * file can be read, else the nearest frame already indexed. The exact one
 * matters: in a long video indexed frames are over half a minute apart, and
 * the nearest can be another shot altogether.
 */
async function vectorAt(video: VideoSource, atSeconds: number): Promise<number[] | null> {
  const last = video.durationSeconds ? Math.max(0, video.durationSeconds - 1) : atSeconds;
  try {
    const [exact] = await embedSeconds(video, [Math.min(Math.floor(atSeconds), last)]);
    if (exact) return exact;
  } catch {
    // The model couldn't run; the index may still answer.
  }
  const [indexed] = await db
    .select({ embedding: videoFrameEmbeddings.embedding })
    .from(videoFrameEmbeddings)
    .where(and(eq(videoFrameEmbeddings.mediaItemId, video.id), eq(videoFrameEmbeddings.model, IMAGE_MODEL)))
    .orderBy(sql`abs(${videoFrameEmbeddings.atSeconds} - ${Math.floor(atSeconds)}::int)`)
    .limit(1);
  return indexed?.embedding ?? null;
}

/**
 * Moments in other videos that look like this one: one per video, closest
 * first. Null when this profile can't see the video.
 */
export async function similarMoments(
  videoId: number,
  atSeconds: number,
  profile: number,
  performerId?: number,
): Promise<{ moments: MomentHit[]; reason: NoMatch | null } | null> {
  const video = await videoSource(videoId, profile);
  if (!video) return null;
  const vector = await vectorAt(video, atSeconds);
  if (!vector) return { moments: [], reason: "notIndexed" };
  const best = await bestFramePerVideo(
    vector,
    profile,
    performerId === undefined ? [] : [performerId],
    SIMILAR_CANDIDATES,
    videoId,
  );
  const moments = await withTiles(best.slice(0, SIMILAR_MOMENT_LIMIT));
  return { moments, reason: moments.length ? null : "nothing" };
}

/** The photos from this video's own set that look most like a second of it. */
export async function photosForMoment(
  videoId: number,
  atSeconds: number,
  profile: number,
): Promise<{ photos: PhotoHit[]; reason: NoMatch | null } | null> {
  const video = await videoSource(videoId, profile);
  if (!video) return null;
  if (video.albumId === null) return { photos: [], reason: "noPhotos" };
  const vector = await vectorAt(video, atSeconds);
  if (!vector) return { photos: [], reason: "notIndexed" };
  const target = sql`${JSON.stringify(vector)}::vector`;
  // One album is small, so every photo is compared; the plus zero keeps the
  // planner off the library-wide index, which could stop short of them.
  const distance = sql`(${photoEmbeddings.embedding} <=> ${target}) + 0`;
  const photos = await db
    .select({
      id: mediaItems.id,
      title: mediaItems.title,
      albumId: mediaItems.albumId,
      albumTitle: albums.title,
      similarity: sql<number>`(1 - (${photoEmbeddings.embedding} <=> ${target}))::float8`,
    })
    .from(photoEmbeddings)
    .innerJoin(mediaItems, eq(mediaItems.id, photoEmbeddings.mediaItemId))
    .leftJoin(albums, eq(albums.id, mediaItems.albumId))
    .where(and(eq(photoEmbeddings.model, IMAGE_MODEL), eq(mediaItems.albumId, video.albumId), visibleItems(profile)))
    .orderBy(distance)
    .limit(MATCHING_PHOTO_LIMIT);
  return { photos, reason: photos.length ? null : "noPhotos" };
}

/** The videos a photo was taken with: those the scanner linked to its album. */
async function videosOfPhoto(photoId: number, profile: number): Promise<number[]> {
  const [photo] = await db
    .select({ albumId: mediaItems.albumId })
    .from(mediaItems)
    .innerJoin(mediaItemTypes, eq(mediaItemTypes.id, mediaItems.itemTypeId))
    .where(and(eq(mediaItems.id, photoId), eq(mediaItemTypes.name, "photo"), visibleItems(profile)));
  if (!photo || photo.albumId === null) return [];
  const rows = await db
    .select({ id: mediaItems.id })
    .from(mediaItems)
    .innerJoin(mediaItemTypes, eq(mediaItemTypes.id, mediaItems.itemTypeId))
    .where(and(eq(mediaItems.albumId, photo.albumId), eq(mediaItemTypes.name, "video"), visibleItems(profile)));
  return rows.map((r) => r.id);
}

/** Whether a photo has a video to look in: what the viewer's button waits for. */
export async function photoHasVideo(photoId: number, profile: number): Promise<boolean> {
  return (await videosOfPhoto(photoId, profile)).length > 0;
}

export type PhotoMoment = {
  moment: { id: number; atSeconds: number; same: boolean } | null;
  reason: NoMatch | null;
};

/**
 * The second of the photo's own video that looks most like it: the closest
 * indexed frame first, then a few frames around it, as those are too far
 * apart to land exactly. Parts the profile cut are left out.
 */
export async function momentForPhoto(photoId: number, profile: number): Promise<PhotoMoment> {
  const videoIds = await videosOfPhoto(photoId, profile);
  if (!videoIds.length) return { moment: null, reason: "noVideo" };
  const [photo] = await db
    .select({ embedding: photoEmbeddings.embedding })
    .from(photoEmbeddings)
    .where(and(eq(photoEmbeddings.mediaItemId, photoId), eq(photoEmbeddings.model, IMAGE_MODEL)));
  if (!photo) return { moment: null, reason: "notIndexed" };

  const target = sql`${JSON.stringify(photo.embedding)}::vector`;
  const indexed = and(eq(videoFrameEmbeddings.model, IMAGE_MODEL), inArray(videoFrameEmbeddings.mediaItemId, videoIds));
  const [near] = await db
    .select({
      id: videoFrameEmbeddings.mediaItemId,
      atSeconds: videoFrameEmbeddings.atSeconds,
      similarity: sql<number>`(1 - (${videoFrameEmbeddings.embedding} <=> ${target}))::float8`,
    })
    .from(videoFrameEmbeddings)
    .where(and(indexed, outsideCuts(profile, videoFrameEmbeddings.mediaItemId, videoFrameEmbeddings.atSeconds)))
    // Every frame of these few videos, as for photosForMoment above.
    .orderBy(sql`(${videoFrameEmbeddings.embedding} <=> ${target}) + 0`, asc(videoFrameEmbeddings.atSeconds))
    .limit(1);
  if (!near) {
    // Read, but all of it cut, isn't the same as not read yet.
    const [any] = await db.select({ at: videoFrameEmbeddings.atSeconds }).from(videoFrameEmbeddings).where(indexed).limit(1);
    return { moment: null, reason: any ? "nothing" : "notIndexed" };
  }

  let best = { atSeconds: near.atSeconds, similarity: near.similarity };
  const video = await videoSource(near.id, profile);
  if (video?.durationSeconds) {
    const { interval } = spriteLayout(video.durationSeconds);
    const cuts = (await cutsByVideo(profile, [near.id])).get(near.id) ?? [];
    const around = [-0.5, -0.25, 0.25, 0.5]
      .map((share) => Math.round(near.atSeconds + share * interval))
      .filter((at) => at >= 0 && at < video.durationSeconds! && at !== near.atSeconds && !touchesCut(at, at + 1, cuts));
    const vectors = await embedSeconds(video, around).catch(() => []);
    vectors.forEach((vector, i) => {
      if (!vector) return;
      const similarity = vector.reduce((sum, x, k) => sum + x * photo.embedding[k], 0);
      if (similarity > best.similarity) best = { atSeconds: around[i], similarity };
    });
  }
  return {
    moment: { id: near.id, atSeconds: best.atSeconds, same: best.similarity >= SAME_MOMENT_SIMILARITY },
    reason: null,
  };
}

/**
 * Photos and moments by id, for a reopened Ask answer: only what this
 * profile can still see and hasn't cut since, in the order given.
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
  const cuts = await cutsByVideo(profile, [...titleOf.keys()]);
  const visible = momentRefs.filter((m) => titleOf.has(m.id) && !touchesCut(m.at, m.at + 1, cuts.get(m.id) ?? []));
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
