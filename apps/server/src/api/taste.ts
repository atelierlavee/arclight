// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../db/client.js";
import {
  mediaItems,
  mediaItemTypes,
  playbackStates,
  profileTaste,
  profileTasteDismissals,
  studios,
  tags,
  tasteMoodPeriods,
  tasteMoods,
} from "../db/schema.js";
import { profileId } from "../auth/profileContext.js";
import { visibleItems } from "../library/visibility.js";
import { forgetTaste, pickCandidates, reasonFor, tasteFor } from "../library/taste.js";
import { activeMood, ensureMoods, listMoods, MAX_MOOD_HOURS, moodModel, setMood, type Mood } from "../library/tasteMoods.js";
import { fetchRelated, isId, itemColumnsFor, parseId, playbackColumns, playbackJoin, withPlayback } from "./mediaItemQueries.js";

/** Picks shown at most, for Home's row. */
const PICKS_MAX = 24;
/** The surprise draws from this many of the best, weighted towards the top. */
const SURPRISE_POOL = 40;

/** A mood's name, at most this long. */
const MOOD_NAME_MAX = 40;
/** Tags one mood may have. */
const MOOD_TAGS_MAX = 30;

/**
 * The taste engine's routes (library/taste.ts): what it picks, "Not for me",
 * what it has learned, starting over, and tonight's mood
 * (library/tasteMoods.ts). All per profile; the decoy gets empty answers or
 * nothing at all (auth/ownerRoutes.ts).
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
    const mood = moodOf(await activeMood(profile));
    if (!model.ready) return { ready: false, items: [], mood };
    const ids = (await pickCandidates(profile, model)).slice(0, limit);
    const items = await cards(profile, ids);
    const reasons = await Promise.all(items.map((item) => reasonFor(model, item.id)));
    return { ready: true, items: items.map((item, i) => ({ ...item, reason: reasons[i] })), mood };
  });

  // One video for the surprise picker: drawn at random, but from the best of
  // your taste and weighted towards the top — still a surprise, rarely a miss.
  app.get<{ Querystring: { minDuration?: string; maxDuration?: string; exclude?: string } }>(
    "/api/taste/surprise",
    async (request) => {
      const profile = profileId(request);
      const model = await tasteFor(profile);
      const mood = moodOf(await activeMood(profile));
      if (!model.ready) return { ready: false, item: null, mood };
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
      if (pool.length === 0) return { ready: true, item: null, mood };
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
      return { ready: true, item: item ? { ...item, reason: await reasonFor(model, item.id) } : null, mood };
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
    // While a mood is on, "Not for me" means not for this mood: it keeps the
    // video out of this mood only, and teaches only this mood.
    const moodId = (await activeMood(profile))?.id ?? null;
    await db.insert(profileTasteDismissals).values({ profileId: profile, mediaItemId: id, moodId }).onConflictDoNothing();
    forgetTaste(profile);
    return { ok: true, moodId };
  });

  // Takes a "Not for me" back: `?mood=` names which (0 for the one said
  // with no mood on); without it, every one for that video.
  app.delete<{ Params: { id: string }; Querystring: { mood?: string } }>("/api/taste/dismissals/:id", async (request, reply) => {
    const profile = profileId(request);
    const id = parseId(request.params.id);
    const mood = request.query.mood;
    const moodId = mood === undefined ? undefined : mood === "0" ? 0 : parseId(mood);
    if (id === null || moodId === null) {
      reply.code(404);
      return { error: "Not found" };
    }
    await db
      .delete(profileTasteDismissals)
      .where(
        and(
          eq(profileTasteDismissals.profileId, profile),
          eq(profileTasteDismissals.mediaItemId, id),
          moodId === undefined ? undefined : sql`coalesce(${profileTasteDismissals.moodId}, 0) = ${moodId}`,
        ),
      );
    forgetTaste(profile);
    return { ok: true };
  });

  // What it has learned, for Settings: who and what you go for, what it
  // learns from, and what you have turned down.
  app.get("/api/taste", async (request) => {
    const profile = profileId(request);
    const model = await tasteFor(profile);
    const dismissed = await db
      .select({ id: mediaItems.id, title: mediaItems.title, moodId: profileTasteDismissals.moodId, mood: tasteMoods.name })
      .from(profileTasteDismissals)
      .innerJoin(mediaItems, eq(mediaItems.id, profileTasteDismissals.mediaItemId))
      .leftJoin(tasteMoods, eq(tasteMoods.id, profileTasteDismissals.moodId))
      .where(and(eq(profileTasteDismissals.profileId, profile), visibleItems(profile)))
      .orderBy(profileTasteDismissals.createdAt);
    const [reset] = await db.select().from(profileTaste).where(eq(profileTaste.profileId, profile));
    const names = (list: { id: number; name: string }[]) => list.map(({ id, name }) => ({ id, name }));
    // What each mood has learned from what you did while it was on.
    await ensureMoods(profile);
    const moods = await Promise.all(
      (await listMoods(profile)).map(async (mood) => {
        const fit = model.ready ? await moodModel(profile, mood, model) : null;
        return {
          id: mood.id,
          name: mood.name,
          learned: fit?.learned ?? false,
          muses: names(fit?.muses ?? []),
          tags: names(fit?.tags ?? []),
        };
      }),
    );
    return {
      moods,
      ready: model.ready,
      signals: model.signals,
      muses: names(model.muses),
      tags: names(model.tags),
      studios: names(model.studios),
      parts: model.parts,
      dismissed: dismissed.map((d) => ({ id: d.id, title: d.title, mood: d.moodId !== null ? { id: d.moodId, name: d.mood ?? "" } : null })),
      resetAt: reset?.resetAt ?? null,
    };
  });

  // Start over: forget what watching taught it, every "Not for me", and
  // when each mood was on. Ratings stay — they are yours to change, and
  // carry no date to cut at. A mood that is on stays on, learning afresh.
  app.post("/api/taste/reset", async (request) => {
    const profile = profileId(request);
    const now = new Date();
    const mood = await activeMood(profile);
    await db.transaction(async (tx) => {
      await tx.delete(profileTasteDismissals).where(eq(profileTasteDismissals.profileId, profile));
      await tx.delete(tasteMoodPeriods).where(eq(tasteMoodPeriods.profileId, profile));
      if (mood) await tx.insert(tasteMoodPeriods).values({ profileId: profile, moodId: mood.id, startedAt: now });
      await tx
        .insert(profileTaste)
        .values({ profileId: profile, resetAt: now })
        .onConflictDoUpdate({ target: profileTaste.profileId, set: { resetAt: now } });
    });
    forgetTaste(profile);
    return { ok: true, resetAt: now };
  });
  // ── Moods (library/tasteMoods.ts) ─────────────────────────────────────────

  /** A mood as the client is shown it, with its tags by name. */
  async function moodCards(list: Mood[]) {
    const ids = [...new Set(list.flatMap((m) => m.tagIds))];
    const found = ids.length ? await db.select({ id: tags.id, name: tags.name }).from(tags).where(inArray(tags.id, ids)) : [];
    const byId = new Map(found.map((t) => [t.id, t]));
    return list.map((m) => ({
      id: m.id,
      name: m.name,
      tags: m.tagIds.flatMap((id) => byId.get(id) ?? []),
      maxMinutes: m.maxMinutes,
    }));
  }

  async function moodsAnswer(profile: number) {
    await ensureMoods(profile);
    const active = await activeMood(profile);
    return {
      moods: await moodCards(await listMoods(profile)),
      active: moodOf(active),
      until: active?.until.toISOString() ?? null,
    };
  }

  /** The profile's own mood by id, or null. */
  async function ownMood(profile: number, raw: string): Promise<number | null> {
    const id = parseId(raw);
    if (id === null) return null;
    const [row] = await db
      .select({ id: tasteMoods.id })
      .from(tasteMoods)
      .where(and(eq(tasteMoods.id, id), eq(tasteMoods.profileId, profile)));
    return row?.id ?? null;
  }

  app.get("/api/taste/moods", async (request) => moodsAnswer(profileId(request)));

  // Chooses tonight's mood, or Any mood with `moodId: null`. The client
  // sends when it ends (its next 6 am), since only it knows its own clock.
  app.put<{ Body: { moodId?: unknown; until?: unknown } }>("/api/taste/mood", async (request, reply) => {
    const profile = profileId(request);
    const raw = request.body?.moodId;
    if (raw !== null && !isId(raw)) {
      reply.code(400);
      return { error: "moodId must be a mood id or null" };
    }
    const moodId = raw === null ? null : await ownMood(profile, String(raw));
    if (raw !== null && moodId === null) {
      reply.code(404);
      return { error: "Not found" };
    }
    const until = typeof request.body?.until === "string" ? new Date(request.body.until) : null;
    const latest = Date.now() + MAX_MOOD_HOURS * 3_600_000;
    if (moodId !== null && (!until || Number.isNaN(until.getTime()) || until.getTime() <= Date.now() || until.getTime() > latest)) {
      reply.code(400);
      return { error: `until must be a time in the next ${MAX_MOOD_HOURS} hours` };
    }
    await setMood(profile, moodId, until ?? new Date());
    return moodsAnswer(profile);
  });

  /** A mood's fields from a request body; only what was sent, each checked. */
  async function moodFields(body: Record<string, unknown> | undefined): Promise<
    { name?: string; tagIds?: number[]; maxMinutes?: number | null } | { error: string }
  > {
    const out: { name?: string; tagIds?: number[]; maxMinutes?: number | null } = {};
    if (body?.name !== undefined) {
      const name = typeof body.name === "string" ? body.name.trim() : "";
      if (!name || name.length > MOOD_NAME_MAX) return { error: `name must be 1 to ${MOOD_NAME_MAX} characters` };
      out.name = name;
    }
    if (body?.tagIds !== undefined) {
      if (!Array.isArray(body.tagIds) || body.tagIds.length > MOOD_TAGS_MAX || !body.tagIds.every(isId)) {
        return { error: `tagIds must be up to ${MOOD_TAGS_MAX} tag ids` };
      }
      const wanted = [...new Set(body.tagIds as number[])];
      const found = wanted.length ? await db.select({ id: tags.id }).from(tags).where(inArray(tags.id, wanted)) : [];
      const known = new Set(found.map((t) => t.id));
      out.tagIds = wanted.filter((id) => known.has(id));
    }
    if (body?.maxMinutes !== undefined) {
      const m = body.maxMinutes;
      if (m !== null && !(typeof m === "number" && Number.isInteger(m) && m >= 1 && m <= 600)) {
        return { error: "maxMinutes must be 1 to 600, or null" };
      }
      out.maxMinutes = m as number | null;
    }
    return out;
  }

  app.post<{ Body: Record<string, unknown> }>("/api/taste/moods", async (request, reply) => {
    const profile = profileId(request);
    await ensureMoods(profile);
    const fields = await moodFields(request.body);
    if ("error" in fields || fields.name === undefined) {
      reply.code(400);
      return { error: "error" in fields ? fields.error : "name is required" };
    }
    const [last] = await db
      .select({ position: sql<number>`coalesce(max(${tasteMoods.position}), -1)` })
      .from(tasteMoods)
      .where(eq(tasteMoods.profileId, profile));
    const [mood] = await db
      .insert(tasteMoods)
      .values({ profileId: profile, name: fields.name, tagIds: fields.tagIds ?? [], maxMinutes: fields.maxMinutes ?? null, position: Number(last?.position ?? -1) + 1 })
      .returning({ id: tasteMoods.id });
    return { id: mood.id, ...(await moodsAnswer(profile)) };
  });

  // Edits a mood: its name, tags and length limit, and `position` to move it
  // in the list (the others close up around it).
  app.patch<{ Params: { id: string }; Body: Record<string, unknown> }>("/api/taste/moods/:id", async (request, reply) => {
    const profile = profileId(request);
    const id = await ownMood(profile, request.params.id);
    if (id === null) {
      reply.code(404);
      return { error: "Not found" };
    }
    const fields = await moodFields(request.body);
    if ("error" in fields) {
      reply.code(400);
      return { error: fields.error };
    }
    const position = request.body?.position;
    if (position !== undefined && !(typeof position === "number" && Number.isInteger(position) && position >= 0)) {
      reply.code(400);
      return { error: "position must be a whole number from 0" };
    }
    await db.transaction(async (tx) => {
      if (Object.keys(fields).length > 0) await tx.update(tasteMoods).set(fields).where(eq(tasteMoods.id, id));
      if (typeof position === "number") {
        const order = await tx
          .select({ id: tasteMoods.id })
          .from(tasteMoods)
          .where(eq(tasteMoods.profileId, profile))
          .orderBy(asc(tasteMoods.position), asc(tasteMoods.id));
        const rest = order.map((m) => m.id).filter((m) => m !== id);
        rest.splice(Math.min(position, rest.length), 0, id);
        for (const [i, moodId] of rest.entries()) {
          await tx.update(tasteMoods).set({ position: i }).where(eq(tasteMoods.id, moodId));
        }
      }
    });
    return moodsAnswer(profile);
  });

  // Deleting a mood takes its periods and its "Not for me"s with it, and
  // puts the profile back on Any mood if it was on.
  app.delete<{ Params: { id: string } }>("/api/taste/moods/:id", async (request, reply) => {
    const profile = profileId(request);
    const id = await ownMood(profile, request.params.id);
    if (id === null) {
      reply.code(404);
      return { error: "Not found" };
    }
    await db.transaction(async (tx) => {
      await tx
        .update(profileTaste)
        .set({ moodId: null, moodUntil: null })
        .where(and(eq(profileTaste.profileId, profile), eq(profileTaste.moodId, id)));
      await tx.delete(tasteMoods).where(eq(tasteMoods.id, id));
    });
    forgetTaste(profile);
    return moodsAnswer(profile);
  });
}

/** The mood as picks and surprises name it, or null for Any mood. */
function moodOf(mood: { id: number; name: string } | null): { id: number; name: string } | null {
  return mood ? { id: mood.id, name: mood.name } : null;
}
