// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../db/client.js";
import {
  mediaItemPerformers,
  mediaItemTypes,
  mediaItems,
  performers,
  playbackStates,
  profilePerformerState,
  stashdbScenes,
  studios,
} from "../db/schema.js";
import { profileId } from "../auth/profileContext.js";
import { visibleItems } from "../library/visibility.js";
import { itemIsFavorite, itemRating } from "../library/profileState.js";
import { missingForPerformer, ownershipCheck } from "../library/missingScenes.js";
import {
  chooseMuse,
  currentMuse,
  museCandidates,
  museLine,
  readMuseState,
  rerollMuse,
  storedMuseIfCurrent,
  type MuseState,
} from "../library/muse.js";
import { fetchRelated, isId, itemColumnsFor, playbackColumns, playbackJoin, withPlayback } from "./mediaItemQueries.js";
import { weekWindow } from "./quests.js";

/** How many of the muse's own videos the takeover carries. */
const BEST_LIMIT = 12;
/** How many of their newest StashDB scenes, and of the ones you don't have. */
const FRESH_LIMIT = 8;
const MISSING_LIMIT = 8;

type PerformerCard = { id: number; name: string; hasImage: boolean; hasBanner: boolean; followed: boolean };

async function performerCard(profile: number, performerId: number): Promise<PerformerCard | null> {
  const [row] = await db
    .select({
      id: performers.id,
      name: performers.name,
      hasImage: sql<boolean>`(${performers.imageFile} is not null)`,
      hasBanner: sql<boolean>`(${performers.bannerFile} is not null)`,
      followed: sql<boolean>`exists (select 1 from ${profilePerformerState} pps
        where pps.profile_id = ${profile} and pps.performer_id = ${performers.id} and pps.followed_at is not null)`,
    })
    .from(performers)
    .where(eq(performers.id, performerId));
  return row ?? null;
}

/**
 * The muse's videos, their best first: loved, then rated highest, then the
 * ones replayed most (the replay heatmap Best bits reads too), then newest.
 */
export async function museVideos(profile: number, performerId: number, limit = BEST_LIMIT) {
  const replays = sql<number>`coalesce((select sum(ph.count) from playback_heatmap ph
    where ph.profile_id = ${profile} and ph.media_item_id = ${mediaItems.id}), 0)`;
  const chapters = sql<number>`(select count(*) from profile_chapter_favorites pcf
    where pcf.profile_id = ${profile} and pcf.media_item_id = ${mediaItems.id})`;
  const rows = await db
    .select({ ...itemColumnsFor(profile), ...playbackColumns })
    .from(mediaItems)
    .innerJoin(mediaItemTypes, eq(mediaItems.itemTypeId, mediaItemTypes.id))
    .leftJoin(studios, eq(studios.id, mediaItems.studioId))
    .leftJoin(playbackStates, playbackJoin(profile))
    .where(
      and(
        eq(mediaItemTypes.name, "video"),
        visibleItems(profile),
        sql`exists (select 1 from ${mediaItemPerformers} mip
          where mip.media_item_id = ${mediaItems.id} and mip.performer_id = ${performerId})`,
      ),
    )
    .orderBy(
      desc(itemIsFavorite(profile, mediaItems.id)),
      sql`${itemRating(profile, mediaItems.id)} desc nulls last`,
      desc(chapters),
      desc(replays),
      sql`${mediaItems.releaseDate} desc nulls last`,
      desc(mediaItems.id),
    )
    .limit(limit);
  const related = await fetchRelated(rows.map((row) => row.id));
  return rows.map((row) => withPlayback(row, related));
}

/** Their newest scenes on StashDB, from the cached catalogue, each marked owned or not. */
async function freshFromStashDb(stashdbId: string | null) {
  if (!stashdbId) return [];
  const scenes = await db
    .select()
    .from(stashdbScenes)
    .where(sql`${stashdbScenes.performerStashdbIds} ? ${stashdbId}`)
    .orderBy(sql`${stashdbScenes.date} desc nulls last`)
    .limit(FRESH_LIMIT);
  const owns = await ownershipCheck(scenes);
  return scenes.map((scene) => ({
    sceneId: scene.sceneId,
    title: scene.title,
    date: scene.date,
    image: scene.image,
    studio: scene.studioName,
    performers: scene.performerNames,
    url: `https://stashdb.org/scenes/${scene.sceneId}`,
    owned: owns(scene),
  }));
}

function windowFrom(query: { start?: unknown; week?: unknown }) {
  return weekWindow(query, new Date());
}

async function museBody(profile: number, state: MuseState | null) {
  if (!state) return { muse: null };
  const performer = await performerCard(profile, state.performerId);
  if (!performer) return { muse: null };
  const [link] = await db
    .select({ stashdbId: performers.stashdbId })
    .from(performers)
    .where(eq(performers.id, state.performerId));
  const missing = await missingForPerformer(profile, state.performerId);
  return {
    muse: {
      week: state.week,
      start: state.start,
      pickedBy: state.pickedBy,
      line: museLine(state.week, state.performerId),
      performer,
      best: await museVideos(profile, state.performerId),
      fresh: await freshFromStashDb(link?.stashdbId ?? null),
      missing: {
        linked: missing.linked,
        total: missing.total,
        owned: missing.owned,
        count: missing.missing.length,
        scenes: missing.missing.slice(0, MISSING_LIMIT),
      },
    },
  };
}

export async function museRoutes(app: FastifyInstance): Promise<void> {
  /**
   * This week's muse with everything the takeover shows. The browser sends
   * its week as quests do; the pick is drawn on the first ask of a new week.
   */
  app.get<{ Querystring: { start?: string; week?: string } }>("/api/muse", async (request, reply) => {
    const profile = profileId(request);
    const window = windowFrom(request.query);
    if (!window) {
      reply.code(400);
      return { error: "start and week must name this week" };
    }
    return museBody(profile, await currentMuse(profile, window));
  });

  /** Just who it is, for badges: the stored muse while its week runs. */
  app.get("/api/muse/current", async (request) => {
    const state = await storedMuseIfCurrent(profileId(request));
    return { performerId: state?.performerId ?? null, week: state?.week ?? null };
  });

  /** Everyone who could be muse, for "Pick my muse". */
  app.get("/api/muse/candidates", async (request) => {
    const candidates = await museCandidates(profileId(request));
    return {
      performers: candidates
        .map(({ id, name, favorite }) => ({ id, name, favorite }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
  });

  /** Past muses, newest first, with this week's marked. */
  app.get("/api/muse/history", async (request) => {
    const profile = profileId(request);
    const state = await readMuseState(profile);
    const history = [...(state?.history ?? [])].reverse();
    if (history.length === 0) return { muses: [] };
    const ids = [...new Set(history.map((entry) => entry.performerId))];
    const rows = await db
      .select({
        id: performers.id,
        name: performers.name,
        hasImage: sql<boolean>`(${performers.imageFile} is not null)`,
      })
      .from(performers)
      .where(inArray(performers.id, ids));
    const byId = new Map(rows.map((row) => [row.id, row]));
    const current = await storedMuseIfCurrent(profile);
    return {
      muses: history.flatMap((entry) => {
        const performer = byId.get(entry.performerId);
        return performer ? [{ week: entry.week, current: current?.week === entry.week, performer }] : [];
      }),
    };
  });

  app.post<{ Body: { start?: string; week?: string } }>("/api/muse/reroll", async (request, reply) => {
    const profile = profileId(request);
    const window = windowFrom((request.body ?? {}) as { start?: unknown; week?: unknown });
    if (!window) {
      reply.code(400);
      return { error: "start and week must name this week" };
    }
    return museBody(profile, await rerollMuse(profile, window));
  });

  app.post<{ Body: { performerId?: unknown; start?: string; week?: string } }>(
    "/api/muse/pick",
    async (request, reply) => {
      const profile = profileId(request);
      const body = (request.body ?? {}) as { performerId?: unknown; start?: unknown; week?: unknown };
      const performerId = isId(body.performerId) ? body.performerId : null;
      const window = windowFrom(body);
      if (performerId === null || !window) {
        reply.code(400);
        return { error: "performerId and this week are required" };
      }
      const state = await chooseMuse(profile, window, performerId);
      if (!state) {
        reply.code(404);
        return { error: "Only someone you favourite or follow, with a video here, can be your muse" };
      }
      return museBody(profile, state);
    },
  );
}
