// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { serialized } from "../auth/serialize.js";
import { aliasedTable, and, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../db/client.js";
import { isUniqueViolation } from "../db/errors.js";
import {
  albums,
  mediaItemPerformers,
  mediaItems,
  mediaItemTypes,
  performers,
  playbackStates,
  profilePerformerState,
  studios,
  watchLog,
} from "../db/schema.js";
import { affinityEdges } from "../library/affinity.js";
import { logActivity } from "../activity/log.js";
import { privacyLocked } from "../auth/privacyUnlock.js";
import { visibleItems, visibleItemsSql } from "../library/visibility.js";

// The co-performer query joins media_item_performers and performers to
// themselves — once for the performer whose page this is, once for everyone
// else on the same video. Without aliases both sides resolve to the same
// table and the join condition is meaningless.
const otherCredits = aliasedTable(mediaItemPerformers, "other_credits");
const coPerformer = aliasedTable(performers, "co_performer");
import {
  deletePerformerImage,
  performerImagePath,
  savePerformerImage,
  type PerformerImageKind,
} from "../media/performerImages.js";
import { streamFile } from "../media/streamer.js";
import { normalizeName } from "../scanner/performerNames.js";
import { parsePerformerDetails, type PerformerDetailsBody } from "./performerDetails.js";

import { profileId } from "../auth/profileContext.js";
import { performerIsFollowed } from "../library/following.js";
import {
  itemRating,
  parseNote,
  performerIsFavorite,
  setPerformerFavorite,
  setPerformerNote,
} from "../library/profileState.js";
import {
  fetchRelated,
  itemColumnsFor,
  playbackColumns,
  playbackJoin,
  withPlayback,
} from "./mediaItemQueries.js";
import { ageOn } from "./performerDetails.js";
/**
 * Resolves a name to a performer id, creating the row when it's new.
 * Mirrors the scanner's helper: conflict-tolerant insert then re-select, so
 * two concurrent saves of the same new name can't raise a unique violation.
 */
async function ensurePerformerId(rawName: string): Promise<number> {
  const name = normalizeName(rawName);

  const findId = async (): Promise<number | null> => {
    const [row] = await db
      .select({ id: performers.id })
      .from(performers)
      .where(sql`lower(${performers.name}) = lower(${name})`);
    return row?.id ?? null;
  };

  const existing = await findId();
  if (existing !== null) return existing;

  const [created] = await db
    .insert(performers)
    // Only reached from edits made in the app, so the performer is the
    // user's: the scanner's purge of empty performers must leave it alone.
    .values({ name, origin: "user" })
    .onConflictDoNothing()
    .returning();
  if (created) return created.id;

  const raced = await findId();
  if (raced === null) throw new Error(`Could not resolve performer "${name}"`);
  return raced;
}

/** Collapses case-only and whitespace-only duplicates within one request. */
function dedupeNames(names: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of names) {
    const name = normalizeName(raw);
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
}

/** One performer's favourite flag for one profile. */
async function performerStateFor(
  profile: number,
  performerId: number,
): Promise<{ isFavorite: boolean; note: string | null; followedAt: Date | null }> {
  const [row] = await db
    .select({
      isFavorite: profilePerformerState.isFavorite,
      note: profilePerformerState.note,
      followedAt: profilePerformerState.followedAt,
    })
    .from(profilePerformerState)
    .where(and(eq(profilePerformerState.profileId, profile), eq(profilePerformerState.performerId, performerId)));
  return {
    isFavorite: row?.isFavorite ?? false,
    note: row?.note ?? null,
    followedAt: row?.followedAt ?? null,
  };
}

export async function performerRoutes(app: FastifyInstance): Promise<void> {
  // Archived performers are left out unless `archived=include` asks for them
  // — only the performers page does, to list them in a section of their own.
  // Everything else that reads this (the home row, the filter bar, the
  // editor's suggestions) should behave as if they were not there.
  app.get<{ Querystring: { archived?: string } }>("/api/performers", async (request) => {
    const profile = profileId(request);
    const includeArchived = request.query.archived === "include";
    const videoTypeIds = db
      .select({ id: mediaItemTypes.id })
      .from(mediaItemTypes)
      .where(eq(mediaItemTypes.name, "video"));

    const rows = await db
      .select({
        id: performers.id,
        name: performers.name,
        isFavorite: performerIsFavorite(profile, performers.id),
        isFollowed: performerIsFollowed(profile, performers.id),
        archivedAt: performers.archivedAt,
        hasImage: sql<boolean>`(${performers.imageFile} is not null)`,
        hasBanner: sql<boolean>`(${performers.bannerFile} is not null)`,
        // The stored file names, which change with every upload: folded into
        // the image URLs so a replaced picture is a new URL, not a cached one.
        imageVersion: performers.imageFile,
        bannerVersion: performers.bannerFile,
        imagePositionX: performers.imagePositionX,
        imagePositionY: performers.imagePositionY,
        imageScale: performers.imageScale,
        avatarPositionX: performers.avatarPositionX,
        avatarPositionY: performers.avatarPositionY,
        avatarScale: performers.avatarScale,
        // count(<column>) rather than count(*): on a LEFT JOIN with no match,
        // count(*) counts the NULL-padded row and reports 1.
        videoCount: sql<number>`count(${mediaItems.id})::int`,
        representativeItemId: sql<number | null>`max(${mediaItems.id})`,
        // For the page's sorts and "new faces": when they were added, when
        // their newest video arrived, and the newest release date among them.
        createdAt: performers.createdAt,
        latestAddedAt: sql<string | null>`max(${mediaItems.createdAt})`,
        latestReleaseDate: sql<string | null>`max(${mediaItems.releaseDate})`,
      })
      .from(performers)
      .leftJoin(mediaItemPerformers, eq(mediaItemPerformers.performerId, performers.id))
      // These predicates belong in the join condition, not a WHERE — in a
      // WHERE they would drop performers with no videos entirely, and a
      // zero-video performer is a valid state we rely on (you create one by
      // hand so the scanner's filename pass can match it next scan).
      .leftJoin(
        mediaItems,
        and(
          eq(mediaItems.id, mediaItemPerformers.mediaItemId),
          visibleItems(profile),
          inArray(mediaItems.itemTypeId, videoTypeIds)
        )
      )
      .where(includeArchived ? undefined : isNull(performers.archivedAt))
      .groupBy(
        performers.id,
        performers.name,
        performerIsFavorite(profile, performers.id),
        performerIsFollowed(profile, performers.id),
        performers.imageFile,
        performers.bannerFile
      )
      // Favourites first, then alphabetically within each group. Plain name
      // ordering is ASCII, which sorts "Zoe" before "alice".
      .orderBy(desc(performerIsFavorite(profile, performers.id)), sql`lower(${performers.name})`);

    // The studio each performer appears with most, for the card. Over the
    // same visible videos as the counts above.
    const studioCounts = await db
      .select({
        performerId: mediaItemPerformers.performerId,
        studioId: mediaItems.studioId,
        studioName: studios.name,
        count: sql<number>`count(*)::int`,
      })
      .from(mediaItemPerformers)
      .innerJoin(mediaItems, eq(mediaItems.id, mediaItemPerformers.mediaItemId))
      .innerJoin(studios, eq(studios.id, mediaItems.studioId))
      .where(and(visibleItems(profile), inArray(mediaItems.itemTypeId, videoTypeIds)))
      .groupBy(mediaItemPerformers.performerId, mediaItems.studioId, studios.name);
    const topStudioOf = new Map<number, { name: string; count: number }>();
    for (const row of studioCounts) {
      const top = topStudioOf.get(row.performerId);
      if (!top || row.count > top.count) topStudioOf.set(row.performerId, { name: row.studioName, count: row.count });
    }

    // How long this profile has spent watching each performer, for "most
    // watched".
    const watched = await db
      .select({
        performerId: mediaItemPerformers.performerId,
        seconds: sql<number>`coalesce(sum(${watchLog.seconds}), 0)::int`,
      })
      .from(watchLog)
      .innerJoin(mediaItemPerformers, eq(mediaItemPerformers.mediaItemId, watchLog.mediaItemId))
      .innerJoin(mediaItems, eq(mediaItems.id, watchLog.mediaItemId))
      .where(and(eq(watchLog.profileId, profile), visibleItems(profile)))
      .groupBy(mediaItemPerformers.performerId);
    const watchedSeconds = new Map(watched.map((row) => [row.performerId, row.seconds]));

    return {
      performers: rows.map((row) => ({
        ...row,
        topStudio: topStudioOf.get(row.id)?.name ?? null,
        watchSeconds: watchedSeconds.get(row.id) ?? 0,
      })),
    };
  });

  // The whole library as a graph: every performer with at least one video,
  // and one edge per connected pair. `by` picks what connects them — videos
  // they appear in together (the default), or studios they have in
  // common, which link people who have never shared a scene. Built from flat
  // queries stitched together here, rather than one query with nested
  // aggregates, so each stays a plain GROUP BY.
  app.get<{ Querystring: { by?: string } }>(
    "/api/performers/network",
    async (request) => {
      const profile = profileId(request);
      const by = request.query.by === "studios" ? "studios" : "videos";
      const videoTypeIds = db
        .select({ id: mediaItemTypes.id })
        .from(mediaItemTypes)
        .where(eq(mediaItemTypes.name, "video"));

      const visibleVideoItem = and(
        visibleItems(profile),
        inArray(mediaItems.itemTypeId, videoTypeIds)
      );
      // Archived performers are not drawn, and neither are the links to
      // them — an edge to a node that isn't there has nothing to attach to.
      // Uncorrelated, so it is safe inside queries that are themselves from
      // performers; it never refers to the outer row.
      const activePerformerIds = db
        .select({ id: performers.id })
        .from(performers)
        .where(isNull(performers.archivedAt));
      const visibleVideo = and(
        eq(mediaItems.id, mediaItemPerformers.mediaItemId),
        visibleVideoItem,
        inArray(mediaItemPerformers.performerId, activePerformerIds)
      );

      // Inner joins this time: a performer with no videos has nothing to be
      // connected by, so there is no node to draw for them.
      const nodes = await db
        .select({
          id: performers.id,
          name: performers.name,
          isFavorite: performerIsFavorite(profile, performers.id),
          hasImage: sql<boolean>`(${performers.imageFile} is not null)`,
          hasBanner: sql<boolean>`(${performers.bannerFile} is not null)`,
          imageVersion: performers.imageFile,
          bannerVersion: performers.bannerFile,
          imagePositionX: performers.imagePositionX,
          imagePositionY: performers.imagePositionY,
          imageScale: performers.imageScale,
          avatarPositionX: performers.avatarPositionX,
          avatarPositionY: performers.avatarPositionY,
          avatarScale: performers.avatarScale,
          videoCount: sql<number>`count(*)::int`,
          representativeItemId: sql<number | null>`max(${mediaItems.id})`,
          // For the graph's highlights and hover cards.
          studioCount: sql<number>`count(distinct ${mediaItems.studioId})::int`,
          // Finished videos count their full length once per play; one in
          // progress counts as far as you got.
          watchedSeconds: sql<number>`coalesce(sum(case
            when ${playbackStates.playCount} > 0
              then coalesce(${mediaItems.durationSeconds}, 0) * ${playbackStates.playCount}
            else coalesce(${playbackStates.positionSeconds}, 0)
          end), 0)::int`,
          averageRating: sql<number | null>`round(avg(${itemRating(profile, mediaItems.id)}), 1)::float`,
        })
        .from(performers)
        .innerJoin(mediaItemPerformers, eq(mediaItemPerformers.performerId, performers.id))
        .innerJoin(mediaItems, visibleVideo)
        .leftJoin(playbackStates, playbackJoin(profile))
        .groupBy(performers.id)
        .orderBy(sql`lower(${performers.name})`);

      // `performer_id < other` counts each pair once, not once from each end.
      const videoEdges = async () => db
        .select({
          source: mediaItemPerformers.performerId,
          target: otherCredits.performerId,
          together: sql<number>`count(*)::int`,
        })
        .from(mediaItemPerformers)
        .innerJoin(mediaItems, visibleVideo)
        .innerJoin(
          otherCredits,
          and(
            eq(otherCredits.mediaItemId, mediaItemPerformers.mediaItemId),
            sql`${otherCredits.performerId} > ${mediaItemPerformers.performerId}`,
            inArray(otherCredits.performerId, activePerformerIds)
          )
        )
        .groupBy(mediaItemPerformers.performerId, otherCredits.performerId);

      // Distinct (performer, studio) pairs across their visible videos.
      const studioEdges = async () =>
        affinityEdges(
          await db
            .selectDistinct({
              performerId: mediaItemPerformers.performerId,
              key: studios.id,
              label: studios.name,
            })
            .from(mediaItemPerformers)
            .innerJoin(mediaItems, visibleVideo)
            .innerJoin(studios, eq(studios.id, mediaItems.studioId))
        );

      const edges =
        by === "studios" ? await studioEdges() : await videoEdges();

      // Each performer's most frequent studio, which the graph colours them by
      // so studio clusters are visible at a glance. Ties go to the name first
      // alphabetically, so the colour doesn't flicker between loads.
      const studioCounts = await db
        .select({
          performerId: mediaItemPerformers.performerId,
          studioId: studios.id,
          studio: studios.name,
          count: sql<number>`count(*)::int`,
        })
        .from(mediaItemPerformers)
        .innerJoin(mediaItems, visibleVideo)
        .innerJoin(studios, eq(studios.id, mediaItems.studioId))
        .groupBy(mediaItemPerformers.performerId, studios.id, studios.name)
        .orderBy(desc(sql`count(*)`), sql`lower(${studios.name})`);

      const topStudio = new Map<number, string>();
      for (const row of studioCounts) {
        if (!topStudio.has(row.performerId)) topStudio.set(row.performerId, row.studio);
      }

      // In studio mode the graph can draw the studios themselves, each linked
      // to the performers who have worked for it — the same rows as above,
      // plus each studio's own size for the circle.
      const studioGraph =
        by === "studios"
          ? {
              studios: await db
                .select({
                  id: studios.id,
                  name: studios.name,
                  videoCount: sql<number>`count(*)::int`,
                })
                .from(mediaItems)
                .innerJoin(studios, eq(studios.id, mediaItems.studioId))
                .where(visibleVideoItem)
                .groupBy(studios.id, studios.name)
                .orderBy(sql`lower(${studios.name})`),
              memberships: studioCounts.map((row) => ({
                performerId: row.performerId,
                studioId: row.studioId,
                videos: row.count,
              })),
            }
          : {};

      return {
        by,
        nodes: nodes.map((node) => ({ ...node, topStudio: topStudio.get(node.id) ?? null })),
        edges,
        ...studioGraph,
      };
    }
  );

  // Backs the profile page: the performer plus enough aggregate to render the
  // header without a second round trip.
  app.get<{ Params: { id: string } }>("/api/performers/:id", async (request, reply) => {
    const profile = profileId(request);
    const id = Number(request.params.id);

    const [performer] = await db.select().from(performers).where(eq(performers.id, id));
    if (!performer) {
      reply.code(404);
      return { error: "Not found" };
    }

    const videoTypeIds = db
      .select({ id: mediaItemTypes.id })
      .from(mediaItemTypes)
      .where(eq(mediaItemTypes.name, "video"));

    const [totals] = await db
      .select({
        videoCount: sql<number>`count(*)::int`,
        totalDurationSeconds: sql<number>`coalesce(sum(${mediaItems.durationSeconds}), 0)::int`,
      })
      .from(mediaItemPerformers)
      .innerJoin(
        mediaItems,
        and(
          eq(mediaItems.id, mediaItemPerformers.mediaItemId),
          visibleItems(profile),
          inArray(mediaItems.itemTypeId, videoTypeIds)
        )
      )
      .where(eq(mediaItemPerformers.performerId, id));

    // The performer's videos, as one reusable join condition. Every aggregate
    // below counts exactly the same set the profile grid will show, so the
    // section counts can't disagree with what's rendered.
    const performerVideos = and(
      eq(mediaItems.id, mediaItemPerformers.mediaItemId),
      visibleItems(profile),
      inArray(mediaItems.itemTypeId, videoTypeIds)
    );

    // `name` is nullable here on purpose — a LEFT JOIN leaves it null for
    // videos with no studio, and that bucket has to exist or those videos
    // vanish from a grouped view.
    const studioBreakdown = await db
      .select({ name: studios.name, count: sql<number>`count(*)::int` })
      .from(mediaItemPerformers)
      .innerJoin(mediaItems, performerVideos)
      .leftJoin(studios, eq(studios.id, mediaItems.studioId))
      .where(eq(mediaItemPerformers.performerId, id))
      .groupBy(studios.name)
      // Alphabetical, matching GET /api/studios — ordering by count meant the
      // sections reshuffled as the library grew, so a studio was never in the
      // same place twice. "No studio" sorts last: it isn't a name.
      .orderBy(sql`lower(${studios.name}) asc nulls last`);

    const yearBreakdown = await db
      .select({
        year: sql<number | null>`extract(year from ${mediaItems.releaseDate})::int`,
        count: sql<number>`count(*)::int`,
      })
      .from(mediaItemPerformers)
      .innerJoin(mediaItems, performerVideos)
      .where(eq(mediaItemPerformers.performerId, id))
      .groupBy(sql`extract(year from ${mediaItems.releaseDate})`)
      .orderBy(desc(sql`extract(year from ${mediaItems.releaseDate})`));

    const [watch] = await db
      .select({
        watched: sql<number>`count(*) filter (where ${playbackStates.completedAt} is not null)::int`,
        inProgress: sql<number>`count(*) filter (
          where ${playbackStates.positionSeconds} > 15 and ${playbackStates.completedAt} is null
        )::int`,
        unwatched: sql<number>`count(*) filter (where ${playbackStates.id} is null)::int`,
      })
      .from(mediaItemPerformers)
      .innerJoin(mediaItems, performerVideos)
      .leftJoin(playbackStates, playbackJoin(profile))
      .where(eq(mediaItemPerformers.performerId, id));

    // Self-join on the join table: anyone credited on a video this performer
    // is also on. Aggregated with GROUP BY rather than a correlated subquery
    // in the select list — drizzle renders `performers.id` unqualified when
    // the outer query has one table, which is ambiguous inside a subquery and
    // fails outright. That exact mistake broke search suggestions before.
    const coPerformerRows = await db
      .select({
        id: coPerformer.id,
        name: coPerformer.name,
        isFavorite: performerIsFavorite(profile, coPerformer.id),
        hasImage: sql<boolean>`(${coPerformer.imageFile} is not null)`,
        hasBanner: sql<boolean>`(${coPerformer.bannerFile} is not null)`,
        imageVersion: coPerformer.imageFile,
        bannerVersion: coPerformer.bannerFile,
        imagePositionX: coPerformer.imagePositionX,
        imagePositionY: coPerformer.imagePositionY,
        imageScale: coPerformer.imageScale,
        avatarPositionX: coPerformer.avatarPositionX,
        avatarPositionY: coPerformer.avatarPositionY,
        avatarScale: coPerformer.avatarScale,
        representativeItemId: sql<number | null>`max(${mediaItems.id})`,
        together: sql<number>`count(*)::int`,
      })
      .from(mediaItemPerformers)
      .innerJoin(mediaItems, performerVideos)
      .innerJoin(
        otherCredits,
        and(
          eq(otherCredits.mediaItemId, mediaItemPerformers.mediaItemId),
          ne(otherCredits.performerId, mediaItemPerformers.performerId)
        )
      )
      .innerJoin(coPerformer, eq(coPerformer.id, otherCredits.performerId))
      .where(eq(mediaItemPerformers.performerId, id))
      .groupBy(
        coPerformer.id,
        coPerformer.name,
        coPerformer.imageFile,
        coPerformer.bannerFile,
        coPerformer.imagePositionX,
        coPerformer.imagePositionY,
        coPerformer.imageScale,
        coPerformer.avatarPositionX,
        coPerformer.avatarPositionY,
        coPerformer.avatarScale
      )
      .orderBy(desc(sql`count(*)`), sql`lower(${coPerformer.name})`);

    // Their own video totals, in one grouped query rather than a correlated
    // subquery per row. A subquery here rendered `from "co_performer"` — the
    // alias, not a real table — and failed outright. Aliases are only valid
    // in the query that declares them.
    const coPerformerIds = coPerformerRows.map((row) => row.id);
    const coTotals =
      coPerformerIds.length === 0
        ? []
        : await db
            .select({
              performerId: mediaItemPerformers.performerId,
              videoCount: sql<number>`count(*)::int`,
            })
            .from(mediaItemPerformers)
            .innerJoin(
              mediaItems,
              and(
                eq(mediaItems.id, mediaItemPerformers.mediaItemId),
                visibleItems(profile),
                inArray(mediaItems.itemTypeId, videoTypeIds)
              )
            )
            .where(inArray(mediaItemPerformers.performerId, coPerformerIds))
            .groupBy(mediaItemPerformers.performerId);

    const totalByPerformerId = new Map(coTotals.map((r) => [r.performerId, r.videoCount]));

    // Two different frames where possible, so the blurred backdrop isn't the
    // same picture as the portrait sitting on top of it.
    const recentItems = await db
      .select({ id: mediaItems.id })
      .from(mediaItemPerformers)
      .innerJoin(
        mediaItems,
        and(
          eq(mediaItems.id, mediaItemPerformers.mediaItemId),
          visibleItems(profile),
          inArray(mediaItems.itemTypeId, videoTypeIds)
        )
      )
      .where(eq(mediaItemPerformers.performerId, id))
      .orderBy(desc(mediaItems.id))
      .limit(2);

    const personal = await performerStateFor(profile, performer.id);
    return {
      id: performer.id,
      name: performer.name,
      hasImage: performer.imageFile !== null,
      hasBanner: performer.bannerFile !== null,
      imageVersion: performer.imageFile,
      bannerVersion: performer.bannerFile,
      isFavorite: personal.isFavorite,
      // This profile's private note, never another's.
      note: personal.note,
      followedAt: personal.followedAt,
      archivedAt: performer.archivedAt,
      // Detail only, deliberately: a bio is prose, and the performers grid
      // renders every performer as a card that would carry text nothing shows.
      bio: performer.bio,
      gender: performer.gender,
      birthdate: performer.birthdate,
      country: performer.country,
      ethnicity: performer.ethnicity,
      hairColor: performer.hairColor,
      eyeColor: performer.eyeColor,
      heightCm: performer.heightCm,
      measurements: performer.measurements,
      tattoos: performer.tattoos,
      piercings: performer.piercings,
      careerStart: performer.careerStart,
      careerEnd: performer.careerEnd,
      // The StashDB performer this one is linked to, so its lookup opens on it.
      stashdbId: performer.stashdbId,
      studios: studioBreakdown,
      years: yearBreakdown,
      watch: watch ?? { watched: 0, inProgress: 0, unwatched: 0 },
      coPerformers: coPerformerRows.map((row) => ({
        ...row,
        videoCount: totalByPerformerId.get(row.id) ?? 0,
      })),
      bannerPositionY: performer.bannerPositionY,
      imagePositionX: performer.imagePositionX,
      imagePositionY: performer.imagePositionY,
      imageScale: performer.imageScale,
      avatarPositionX: performer.avatarPositionX,
      avatarPositionY: performer.avatarPositionY,
      avatarScale: performer.avatarScale,
      videoCount: totals?.videoCount ?? 0,
      totalDurationSeconds: totals?.totalDurationSeconds ?? 0,
      representativeItemId: recentItems[0]?.id ?? null,
      bannerItemId: recentItems[1]?.id ?? recentItems[0]?.id ?? null,
    };
  });

  // 404 rather than a placeholder when nothing has been uploaded — the client
  // uses the failure to fall back to a frame from one of their videos.
  app.get<{ Params: { id: string }; Querystring: { kind?: string } }>(
    "/api/performers/:id/image",
    async (request, reply) => {
      const id = Number(request.params.id);
      const kind: PerformerImageKind = request.query.kind === "banner" ? "banner" : "avatar";

      const [performer] = await db.select().from(performers).where(eq(performers.id, id));
      const fileName = kind === "banner" ? performer?.bannerFile : performer?.imageFile;
      if (!performer || !fileName) {
        reply.code(404);
        return { error: "No image" };
      }

      // Safe to cache hard: the filename carries a random suffix, so a
      // replacement is served from a different URL entirely.
      reply.header("Cache-Control", "private, max-age=31536000, immutable");
      await streamFile(reply, performerImagePath(fileName), "image/jpeg", undefined, false);
    }
  );

  app.post<{ Params: { id: string }; Querystring: { kind?: string } }>(
    "/api/performers/:id/image",
    async (request, reply) => serialized(`image:${request.params.id}`, async () => {
      const id = Number(request.params.id);
      const kind: PerformerImageKind = request.query.kind === "banner" ? "banner" : "avatar";

      const [performer] = await db.select().from(performers).where(eq(performers.id, id));
      if (!performer) {
        reply.code(404);
        return { error: "Not found" };
      }

      const upload = await request.file();
      if (!upload) {
        reply.code(400);
        return { error: "No file uploaded" };
      }

      let buffer: Buffer;
      try {
        buffer = await upload.toBuffer();
      } catch {
        // Thrown when the multipart limit is exceeded.
        reply.code(413);
        return { error: "Image is too large" };
      }

      let fileName: string;
      try {
        fileName = await savePerformerImage(buffer, id, kind);
      } catch {
        // sharp refuses anything it can't decode, which is what rejects a
        // non-image with the right extension.
        reply.code(400);
        return { error: "That file could not be read as an image" };
      }

      const previous = kind === "banner" ? performer.bannerFile : performer.imageFile;
      await db
        .update(performers)
        .set(
          kind === "banner"
            ? // Reset the framing: a position chosen for the previous picture
              // is meaningless against a new one.
              { bannerFile: fileName, bannerPositionY: 50 }
            : { imageFile: fileName }
        )
        .where(eq(performers.id, id));
      // Only after the row points at the new file, so a failure here leaves a
      // stray file rather than a broken reference.
      await deletePerformerImage(previous);

      await logActivity(
        "performer",
        `${kind === "banner" ? "Banner" : "Photo"} uploaded for "${performer.name}"`,
        { performerId: id, kind },
      );
      return { ok: true, kind };
    })
  );

  app.delete<{ Params: { id: string }; Querystring: { kind?: string } }>(
    "/api/performers/:id/image",
    async (request, reply) => serialized(`image:${request.params.id}`, async () => {
      const id = Number(request.params.id);
      const kind: PerformerImageKind = request.query.kind === "banner" ? "banner" : "avatar";

      const [performer] = await db.select().from(performers).where(eq(performers.id, id));
      if (!performer) {
        reply.code(404);
        return { error: "Not found" };
      }

      const previous = kind === "banner" ? performer.bannerFile : performer.imageFile;
      await db
        .update(performers)
        .set(kind === "banner" ? { bannerFile: null } : { imageFile: null })
        .where(eq(performers.id, id));
      await deletePerformerImage(previous);

      // Nothing to remove is not an event.
      if (previous) await logActivity(
        "performer",
        `${kind === "banner" ? "Banner" : "Photo"} removed from "${performer.name}"`,
        { performerId: id, kind },
      );
      return { ok: true, kind };
    })
  );

  // Replaces an item's whole performer set, matching how the editor works:
  // you edit the list, then save. Unknown names are created on the fly.
  app.put<{ Params: { id: string }; Body: { performerNames: string[] } }>(
    "/api/media-items/:id/performers",
    async (request, reply) => {
      const itemId = Number(request.params.id);
      const names = dedupeNames(request.body.performerNames ?? []);

      const [item] = await db.select().from(mediaItems).where(eq(mediaItems.id, itemId));
      if (!item) {
        reply.code(404);
        return { error: "Not found" };
      }

      const performerIds = await Promise.all(names.map(ensurePerformerId));

      // Transactional because a crash between the delete and the insert would
      // lose the set *and* leave performersSource = 'user', so the scanner
      // would never restore it.
      await db.transaction(async (tx) => {
        await tx
          .delete(mediaItemPerformers)
          .where(eq(mediaItemPerformers.mediaItemId, itemId));
        if (performerIds.length > 0) {
          await tx
            .insert(mediaItemPerformers)
            .values(performerIds.map((performerId) => ({ mediaItemId: itemId, performerId })))
            .onConflictDoNothing();
        }
        // From here the folder layout no longer decides this item's
        // performers — including when the list is now deliberately empty.
        await tx
          .update(mediaItems)
          .set({ performersSource: "user", updatedAt: new Date() })
          .where(eq(mediaItems.id, itemId));
      });

      const assigned =
        performerIds.length > 0
          ? await db
              .select({ id: performers.id, name: performers.name })
              .from(performers)
              .where(inArray(performers.id, performerIds))
          : [];

      await logActivity(
        "performer",
        `Performers on "${item.title}" set to ${names.length > 0 ? names.join(", ") : "(none)"}`,
        { performerNames: names },
        itemId,
      );

      return { performers: assigned };
    }
  );

  app.patch<{
    Params: { id: string };
    Body: PerformerDetailsBody & {
      name?: string;
      bio?: string | null;
      isFavorite?: boolean;
      /** True archives them now; false brings them back. */
      archived?: boolean;
      bannerPositionY?: number;
      imagePositionX?: number;
      imagePositionY?: number;
      imageScale?: number;
      /** The circle's own framing; null clears it back to the tile's. */
      avatarPositionX?: number | null;
      avatarPositionY?: number | null;
      avatarScale?: number | null;
    };
  }>(
    "/api/performers/:id",
    async (request, reply) => {
      const id = Number(request.params.id);
      const profile = profileId(request);
      // The one per-profile field on a library-wide record: a non-owner may
      // favourite a performer and nothing else (auth/ownerRoutes.ts).
      const body = request.body ?? {};
      if (!request.profile?.isOwner && Object.keys(body).some((key) => key !== "isFavorite")) {
        reply.code(403);
        return { error: "Only the owner profile can edit performers", code: "owner_only" };
      }
      if (body.isFavorite !== undefined && typeof body.isFavorite !== "boolean") {
        reply.code(400);
        return { error: "isFavorite must be a boolean" };
      }
      const {
        bio,
        isFavorite,
        archived,
        bannerPositionY,
        imagePositionX,
        imagePositionY,
        imageScale,
        avatarPositionX,
        avatarPositionY,
        avatarScale,
      } = body;

      // Every field is optional and saved on its own: the drag controls, the
      // bio editor and the details form each patch only what they show.
      const partial: Partial<typeof performers.$inferInsert> = {};

      if (archived !== undefined) partial.archivedAt = archived ? new Date() : null;

      if (bio !== undefined) {
        const trimmed = bio?.trim();
        // Empty string stored as null, so "cleared" and "never written" are
        // one state rather than two that render identically.
        partial.bio = trimmed ? trimmed : null;
      }

      // Clamped rather than rejected — a value outside range is a client
      // rounding artefact, not something worth failing a save over.
      const clamp = (v: number, lo: number, hi: number) =>
        Math.max(lo, Math.min(hi, Math.round(Number(v) || lo)));
      if (bannerPositionY !== undefined) partial.bannerPositionY = clamp(bannerPositionY, 0, 100);
      if (imagePositionX !== undefined) partial.imagePositionX = clamp(imagePositionX, 0, 100);
      if (imagePositionY !== undefined) partial.imagePositionY = clamp(imagePositionY, 0, 100);
      // Floor of 100: below it the portrait stops covering its tile.
      if (imageScale !== undefined) partial.imageScale = clamp(imageScale, 100, 300);
      if (avatarPositionX !== undefined)
        partial.avatarPositionX = avatarPositionX === null ? null : clamp(avatarPositionX, 0, 100);
      if (avatarPositionY !== undefined)
        partial.avatarPositionY = avatarPositionY === null ? null : clamp(avatarPositionY, 0, 100);
      if (avatarScale !== undefined)
        partial.avatarScale = avatarScale === null ? null : clamp(avatarScale, 100, 300);

      // Profile facts are rejected rather than clamped: see performerDetails.ts.
      const details = parsePerformerDetails(body);
      if (!details.ok) {
        reply.code(400);
        return { error: details.error };
      }
      Object.assign(partial, details.value);

      const [existing] = await db.select().from(performers).where(eq(performers.id, id));
      if (!existing) {
        reply.code(404);
        return { error: "Not found" };
      }

      if (body.name !== undefined) {
        const name = normalizeName(body.name ?? "");
        if (!name) {
          reply.code(400);
          return { error: "name cannot be empty" };
        }
        // Checked up front so a collision reads as a 409 rather than surfacing
        // the raw unique-index violation as a 500.
        const [clash] = await db
          .select({ id: performers.id })
          .from(performers)
          .where(sql`lower(${performers.name}) = lower(${name}) and ${performers.id} <> ${id}`);
        if (clash) {
          reply.code(409);
          return { error: `A performer named "${name}" already exists` };
        }
        partial.name = name;
      }

      // Checked against what will be stored, so sending only one end of the
      // range cannot leave it backwards.
      const careerStart = partial.careerStart !== undefined ? partial.careerStart : existing.careerStart;
      const careerEnd = partial.careerEnd !== undefined ? partial.careerEnd : existing.careerEnd;
      if (careerStart != null && careerEnd != null && careerStart > careerEnd) {
        reply.code(400);
        return { error: "careerStart cannot be after careerEnd" };
      }

      if (isFavorite === undefined && Object.keys(partial).length === 0) {
        reply.code(400);
        return { error: "Nothing to update" };
      }

      if (isFavorite !== undefined) await setPerformerFavorite(profile, id, isFavorite);

      if (Object.keys(partial).length > 0) {
        try {
          await db.update(performers).set(partial).where(eq(performers.id, id));
        } catch (error) {
          // A rename racing another save of the same name: the index decides.
          if (!isUniqueViolation(error)) throw error;
          reply.code(409);
          return { error: `A performer named "${partial.name}" already exists` };
        }
      }

      const [updated] = await db.select().from(performers).where(eq(performers.id, id));

      // Only the owner's edits: a non-owner can only favourite, and their
      // favourites are their own business, not the library's log.
      if (request.profile?.isOwner) {
        const changes: string[] = [];
        if (partial.name !== undefined && partial.name !== existing.name) changes.push(`name → "${partial.name}"`);
        if (bio !== undefined) changes.push(partial.bio ? "bio updated" : "bio cleared");
        if (isFavorite !== undefined) changes.push(isFavorite ? "favorited" : "unfavorited");
        if (archived !== undefined) changes.push(archived ? "archived" : "unarchived");
        for (const [field, value] of Object.entries(details.value)) {
          changes.push(value === null ? `${field} cleared` : `${field} → ${String(value)}`);
        }
        // Photo framing isn't logged: each drag of the frame saves, and a
        // line per drag would bury everything else.
        if (changes.length > 0) {
          await logActivity(
            "performer",
            `Edited "${updated.name}": ${changes.join(", ")}`,
            { performerId: id, fields: changes },
          );
        }
      }

      // Answered with this profile's favourite folded in, under the name the
      // column used to have.
      return { performer: { ...updated, isFavorite: (await performerStateFor(profile, id)).isFavorite } };
    }
  );

  /**
   * Every video of theirs, oldest release first, each with how old they were
   * then — the performer page's career timeline. Undated videos come last.
   * Not paged: one performer's videos are a few hundred at most, and the
   * timeline needs all of them to draw its years.
   */
  app.get<{ Params: { id: string } }>("/api/performers/:id/career", async (request, reply) => {
    const profile = profileId(request);
    const id = Number(request.params.id);
    const [performer] = Number.isInteger(id)
      ? await db
          .select({ id: performers.id, birthdate: performers.birthdate })
          .from(performers)
          .where(eq(performers.id, id))
      : [];
    if (!performer) {
      reply.code(404);
      return { error: "Not found" };
    }

    const rows = await db
      .select({ ...itemColumnsFor(profile), ...playbackColumns })
      .from(mediaItems)
      .innerJoin(mediaItemTypes, eq(mediaItems.itemTypeId, mediaItemTypes.id))
      .leftJoin(studios, eq(studios.id, mediaItems.studioId))
      .leftJoin(playbackStates, playbackJoin(profile))
      .where(
        and(
          visibleItems(profile),
          eq(mediaItemTypes.name, "video"),
          inArray(
            mediaItems.id,
            db
              .select({ id: mediaItemPerformers.mediaItemId })
              .from(mediaItemPerformers)
              .where(eq(mediaItemPerformers.performerId, id)),
          ),
        ),
      )
      .orderBy(sql`${mediaItems.releaseDate} asc nulls last`, mediaItems.id);

    const related = await fetchRelated(rows.map((row) => row.id));
    return {
      birthdate: performer.birthdate,
      items: rows.map((row) => ({
        ...withPlayback(row, related),
        ageAtRelease: ageOn(performer.birthdate, row.releaseDate),
      })),
    };
  });

  /**
   * This profile's history with a performer: when it first and last watched
   * one of their videos, how long in all, how many times it finished one,
   * and which of theirs it has spent the most time on. From the hourly watch
   * log, so "first" is as far back as the log goes. Videos hidden from this
   * profile, or no longer in the library, don't count.
   */
  app.get<{ Params: { id: string } }>("/api/performers/:id/history", async (request, reply) => {
    const profile = profileId(request);
    const id = Number(request.params.id);
    const [performer] = Number.isInteger(id)
      ? await db.select({ id: performers.id }).from(performers).where(eq(performers.id, id))
      : [];
    if (!performer) {
      reply.code(404);
      return { error: "Not found" };
    }
    const visible = visibleItemsSql("mi", profile);
    const theirs = sql`mi.id in (select media_item_id from media_item_performers where performer_id = ${id})`;

    const [totals] = (
      await db.execute<{
        firstWatchedAt: string | null;
        lastWatchedAt: string | null;
        seconds: number;
        videosWatched: number;
      }>(sql`
        select min(wl.hour) as "firstWatchedAt", max(wl.hour) as "lastWatchedAt",
          coalesce(sum(wl.seconds), 0)::int as "seconds",
          count(distinct wl.media_item_id)::int as "videosWatched"
        from watch_log wl
        join media_items mi on mi.id = wl.media_item_id
        where wl.profile_id = ${profile} and ${visible} and ${theirs}
      `)
    ).rows;
    const [plays] = (
      await db.execute<{ plays: number }>(sql`
        select coalesce(sum(ps.play_count), 0)::int as "plays"
        from playback_states ps
        join media_items mi on mi.id = ps.media_item_id
        where ps.profile_id = ${profile} and ${visible} and ${theirs}
      `)
    ).rows;
    const [top] = (
      await db.execute<{ id: number; title: string; thumbnailFile: string | null; seconds: number }>(sql`
        select mi.id, mi.title, mi.thumbnail_file as "thumbnailFile", sum(wl.seconds)::int as "seconds"
        from watch_log wl
        join media_items mi on mi.id = wl.media_item_id
        where wl.profile_id = ${profile} and ${visible} and ${theirs}
        group by mi.id
        order by sum(wl.seconds) desc, mi.id
        limit 1
      `)
    ).rows;

    return {
      firstWatchedAt: totals?.firstWatchedAt ?? null,
      lastWatchedAt: totals?.lastWatchedAt ?? null,
      seconds: totals?.seconds ?? 0,
      videosWatched: totals?.videosWatched ?? 0,
      plays: plays?.plays ?? 0,
      mostWatched: top ?? null,
    };
  });

  /**
   * Sets this profile's private note on a performer; null or "" clears it.
   * Its own route rather than a PATCH field, because PATCH is owner-only for
   * everything but the favourite and a note is every profile's to write.
   */
  app.put<{ Params: { id: string }; Body: { note: string | null } }>(
    "/api/performers/:id/note",
    async (request, reply) => {
      const id = Number(request.params.id);
      const parsed = parseNote((request.body as { note?: unknown } | undefined)?.note);
      if (!parsed.ok) {
        reply.code(400);
        return { error: parsed.error };
      }
      if (!Number.isInteger(id)) {
        reply.code(404);
        return { error: "Not found" };
      }
      const [existing] = await db
        .select({ id: performers.id, name: performers.name })
        .from(performers)
        .where(eq(performers.id, id));
      if (!existing) {
        reply.code(404);
        return { error: "Not found" };
      }
      await setPerformerNote(profileId(request), id, parsed.note);
      // The owner's notes only, and never their text.
      if (request.profile?.isOwner) await logActivity(
        "note",
        parsed.note ? `Note on "${existing.name}" updated` : `Note on "${existing.name}" cleared`,
        { performerId: id, cleared: !parsed.note },
      );
      return { ok: true, note: parsed.note };
    },
  );

  app.delete<{ Params: { id: string } }>("/api/performers/:id", async (request, reply) => {
    // Irreversible, and it strips credits off every video they're on, so it
    // sits behind the privacy credential like every other destructive route.
    if (await privacyLocked(request, reply)) return reply;
    const id = Number(request.params.id);

    // One transaction: the unlink, the album clear and the delete either all
    // happen or none do. Separately, a failure partway left a performer with
    // no credits but still listed, or albums pointing at nobody.
    const result = await db.transaction(async (tx) => {
      const [existing] = await tx.select().from(performers).where(eq(performers.id, id));
      if (!existing) return null;

      // No FK in this schema cascades, so the join rows have to go first.
      const unlinked = await tx
        .delete(mediaItemPerformers)
        .where(eq(mediaItemPerformers.performerId, id))
        .returning();
      // Albums name a performer too. Cleared rather than deleted: the album
      // stays and simply stops claiming someone who no longer exists.
      await tx.update(albums).set({ performerId: null }).where(eq(albums.performerId, id));
      await tx.delete(performers).where(eq(performers.id, id));
      return { existing, unlinkedCount: unlinked.length };
    });

    if (!result) {
      reply.code(404);
      return { error: "Not found" };
    }

    // Image files only after the rows are committed: a file deleted for a
    // transaction that then rolled back could not be put back.
    await deletePerformerImage(result.existing.imageFile);
    await deletePerformerImage(result.existing.bannerFile);

    await logActivity(
      "performer",
      `Deleted performer "${result.existing.name}"`,
      { performerId: id, unlinkedCount: result.unlinkedCount },
    );

    // Worth surfacing in the UI: a performer derived from a folder comes back
    // on the next scan for any item still marked 'scanner'. That's correct —
    // the folder still says so — but it looks like the delete failed.
    return { ok: true, unlinkedCount: result.unlinkedCount };
  });
}
