// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { and, eq, inArray } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../db/client.js";
import {
  mediaItems,
  mediaItemTypes,
  playbackStates,
  profileTaste,
  profileTasteDismissals,
  studios,
} from "../db/schema.js";
import { profileId } from "../auth/profileContext.js";
import { visibleItems } from "../library/visibility.js";
import { forgetTaste, pickCandidates, reasonFor, tasteFor } from "../library/taste.js";
import { fetchRelated, isId, itemColumnsFor, parseId, playbackColumns, playbackJoin, withPlayback } from "./mediaItemQueries.js";

/** Picks shown at most, for Home's row. */
const PICKS_MAX = 24;
/** The surprise draws from this many of the best, weighted towards the top. */
const SURPRISE_POOL = 40;

/**
 * The taste engine's routes (library/taste.ts): what it picks, "Not for me",
 * what it has learned, and starting over. All per profile; the decoy gets
 * empty answers (auth/ownerRoutes.ts).
 */
export async function tasteRoutes(app: FastifyInstance): Promise<void> {
  async function cards(profile: number, ids: number[]) {
    if (ids.length === 0) return [];
    const rows = await db
      .select({ ...itemColumnsFor(profile), ...playbackColumns })
      .from(mediaItems)
      .innerJoin(mediaItemTypes, eq(mediaItems.itemTypeId, mediaItemTypes.id))
      .leftJoin(studios, eq(studios.id, mediaItems.studioId))
      .leftJoin(playbackStates, playbackJoin(profile))
      .where(and(inArray(mediaItems.id, ids), visibleItems(profile)));
    const related = await fetchRelated(rows.map((r) => r.id));
    const byId = new Map(rows.map((r) => [r.id, withPlayback(r, related)]));
    return ids.map((id) => byId.get(id)).filter((r) => r !== undefined);
  }

  app.get<{ Querystring: { limit?: string } }>("/api/taste/picks", async (request) => {
    const profile = profileId(request);
    const limit = Math.min(Math.max(Number(request.query.limit) || 12, 1), PICKS_MAX);
    const model = await tasteFor(profile);
    if (!model.ready) return { ready: false, items: [] };
    const ids = (await pickCandidates(profile, model)).slice(0, limit);
    const items = await cards(profile, ids);
    const reasons = await Promise.all(items.map((item) => reasonFor(model, item.id)));
    return { ready: true, items: items.map((item, i) => ({ ...item, reason: reasons[i] })) };
  });

  // One video for the surprise picker: drawn at random, but from the best of
  // your taste and weighted towards the top — still a surprise, rarely a miss.
  app.get<{ Querystring: { minDuration?: string; maxDuration?: string; exclude?: string } }>(
    "/api/taste/surprise",
    async (request) => {
      const profile = profileId(request);
      const model = await tasteFor(profile);
      if (!model.ready) return { ready: false, item: null };
      const min = Number(request.query.minDuration) || null;
      const max = Number(request.query.maxDuration) || null;
      const exclude = new Set((request.query.exclude ?? "").split(",").map(Number).filter(Number.isInteger));
      let ids = (await pickCandidates(profile, model)).filter((id) => !exclude.has(id));
      if (min !== null || max !== null) {
        const pool = ids.slice(0, 400);
        const items = pool.length
          ? await db
              .select({ id: mediaItems.id, duration: mediaItems.durationSeconds })
              .from(mediaItems)
              .where(inArray(mediaItems.id, pool))
          : [];
        const fits = new Set(
          items
            .filter((i) => i.duration !== null && (min === null || i.duration >= min) && (max === null || i.duration < max))
            .map((i) => i.id),
        );
        ids = pool.filter((id) => fits.has(id));
      }
      const pool = ids.slice(0, SURPRISE_POOL);
      if (pool.length === 0) return { ready: true, item: null };
      const weights = pool.map((id) => (model.scores.get(id) ?? 0) ** 3 + 0.001);
      let roll = Math.random() * weights.reduce((a, b) => a + b, 0);
      let chosen = pool[0];
      for (let i = 0; i < pool.length; i++) {
        roll -= weights[i];
        if (roll <= 0) {
          chosen = pool[i];
          break;
        }
      }
      const [item] = await cards(profile, [chosen]);
      return { ready: true, item: item ? { ...item, reason: await reasonFor(model, item.id) } : null };
    },
  );

  app.post<{ Body: { mediaItemId?: unknown } }>("/api/taste/dismissals", async (request, reply) => {
    const profile = profileId(request);
    const raw = request.body?.mediaItemId;
    const id = isId(raw) ? raw : null;
    if (id === null) {
      reply.code(400);
      return { error: "mediaItemId must be a video id" };
    }
    const [item] = await db.select({ id: mediaItems.id }).from(mediaItems).where(and(eq(mediaItems.id, id), visibleItems(profile)));
    if (!item) {
      reply.code(404);
      return { error: "Not found" };
    }
    await db.insert(profileTasteDismissals).values({ profileId: profile, mediaItemId: id }).onConflictDoNothing();
    forgetTaste(profile);
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>("/api/taste/dismissals/:id", async (request, reply) => {
    const profile = profileId(request);
    const id = parseId(request.params.id);
    if (id === null) {
      reply.code(404);
      return { error: "Not found" };
    }
    await db
      .delete(profileTasteDismissals)
      .where(and(eq(profileTasteDismissals.profileId, profile), eq(profileTasteDismissals.mediaItemId, id)));
    forgetTaste(profile);
    return { ok: true };
  });

  // What it has learned, for Settings: who and what you go for, what it
  // learns from, and what you have turned down.
  app.get("/api/taste", async (request) => {
    const profile = profileId(request);
    const model = await tasteFor(profile);
    const dismissed = await db
      .select({ id: mediaItems.id, title: mediaItems.title })
      .from(profileTasteDismissals)
      .innerJoin(mediaItems, eq(mediaItems.id, profileTasteDismissals.mediaItemId))
      .where(and(eq(profileTasteDismissals.profileId, profile), visibleItems(profile)))
      .orderBy(profileTasteDismissals.createdAt);
    const [reset] = await db.select().from(profileTaste).where(eq(profileTaste.profileId, profile));
    const names = (list: { id: number; name: string }[]) => list.map(({ id, name }) => ({ id, name }));
    return {
      ready: model.ready,
      signals: model.signals,
      muses: names(model.muses),
      tags: names(model.tags),
      studios: names(model.studios),
      parts: model.parts,
      dismissed,
      resetAt: reset?.resetAt ?? null,
    };
  });

  // Start over: forget what watching taught it, and every "Not for me".
  // Ratings stay — they are yours to change, and carry no date to cut at.
  app.post("/api/taste/reset", async (request) => {
    const profile = profileId(request);
    const now = new Date();
    await db.transaction(async (tx) => {
      await tx.delete(profileTasteDismissals).where(eq(profileTasteDismissals.profileId, profile));
      await tx
        .insert(profileTaste)
        .values({ profileId: profile, resetAt: now })
        .onConflictDoUpdate({ target: profileTaste.profileId, set: { resetAt: now } });
    });
    forgetTaste(profile);
    return { ok: true, resetAt: now };
  });
}
