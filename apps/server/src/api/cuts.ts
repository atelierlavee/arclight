// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { and, asc, eq, inArray } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { serialized } from "../auth/serialize.js";
import { profileId } from "../auth/profileContext.js";
import { db } from "../db/client.js";
import { mediaItems, profileCuts } from "../db/schema.js";
import { mergeSpans, type Span } from "../library/cuts.js";
import { itemReachable } from "../library/visibility.js";
import { parseId } from "./mediaItemQueries.js";

/**
 * Your cut: parts of a video this profile never wants to see again. The
 * player jumps over them (web: mediaDetail/useCuts.ts); the file is never
 * touched.
 *
 * Every change answers with the video's whole list, because saving one cut
 * can swallow others: they never overlap.
 */

/** The most one video keeps per profile; far past real use. */
const MAX_PER_ITEM = 100;
/** Shorter than this is a slip of the finger, not a part. */
const MIN_SECONDS = 1;
/**
 * A cut ending this close to the end reaches it: the stored length is
 * rounded, and a leftover half second would play as a flash.
 */
const END_SLACK_SECONDS = 1.5;

type Cut = Span & { id: number };

async function listCuts(profile: number, mediaItemId: number): Promise<Cut[]> {
  return db
    .select({ id: profileCuts.id, startSeconds: profileCuts.startSeconds, endSeconds: profileCuts.endSeconds })
    .from(profileCuts)
    .where(and(eq(profileCuts.profileId, profile), eq(profileCuts.mediaItemId, mediaItemId)))
    .orderBy(asc(profileCuts.startSeconds));
}

const tenth = (seconds: number) => Math.round(seconds * 10) / 10;

function spanFrom(body: unknown): Span | null {
  const { startSeconds, endSeconds } = (body ?? {}) as Record<string, unknown>;
  if (typeof startSeconds !== "number" || typeof endSeconds !== "number") return null;
  if (!Number.isFinite(startSeconds) || !Number.isFinite(endSeconds) || startSeconds < 0) return null;
  return { startSeconds: tenth(startSeconds), endSeconds: tenth(endSeconds) };
}

/** Saves a cut, new or (with `editing`) moved, joined with any it overlaps. */
async function saveCut(
  request: FastifyRequest,
  reply: FastifyReply,
  mediaItemId: number,
  editing: number | null,
) {
  const refuse = (code: number, error: string) => {
    reply.code(code);
    return { error };
  };
  const span = spanFrom(request.body);
  if (!span) return refuse(400, "startSeconds and endSeconds must be numbers of seconds, 0 or more");
  const [item] = await db
    .select({ durationSeconds: mediaItems.durationSeconds })
    .from(mediaItems)
    .where(eq(mediaItems.id, mediaItemId));
  const duration = item?.durationSeconds ?? null;
  if (duration !== null && span.endSeconds > duration - END_SLACK_SECONDS) span.endSeconds = duration;
  if (span.endSeconds - span.startSeconds < MIN_SECONDS) return refuse(400, "A cut has to be at least a second long");

  const profile = profileId(request);
  // One at a time per video: two saves at once would each miss the other's
  // cut and leave them overlapping.
  return serialized(`cuts-${profile}-${mediaItemId}`, async () => {
    const existing = await listCuts(profile, mediaItemId);
    if (editing !== null && !existing.some((cut) => cut.id === editing)) return refuse(404, "Not found");
    const others = existing.filter((cut) => cut.id !== editing);
    const merged = mergeSpans([...others, span]);
    if (merged.length > MAX_PER_ITEM) return refuse(409, `A video keeps at most ${MAX_PER_ITEM} cuts`);
    const cutSeconds = merged.reduce((sum, cut) => sum + cut.endSeconds - cut.startSeconds, 0);
    if (duration !== null && duration - cutSeconds < MIN_SECONDS) {
      return refuse(400, "That would leave nothing of the video to watch");
    }

    const joined = merged.find((cut) => cut.startSeconds <= span.startSeconds && cut.endSeconds >= span.endSeconds)!;
    const swallowed = others.filter(
      (cut) => cut.startSeconds >= joined.startSeconds && cut.endSeconds <= joined.endSeconds,
    );
    await db.transaction(async (tx) => {
      if (swallowed.length) {
        await tx.delete(profileCuts).where(inArray(profileCuts.id, swallowed.map((cut) => cut.id)));
      }
      if (editing !== null) await tx.update(profileCuts).set(joined).where(eq(profileCuts.id, editing));
      else await tx.insert(profileCuts).values({ profileId: profile, mediaItemId, ...joined });
    });
    reply.code(editing === null ? 201 : 200);
    return { cuts: await listCuts(profile, mediaItemId) };
  });
}

/** The video one of this profile's cuts is on, or null when it isn't theirs. */
async function videoOfCut(request: FastifyRequest, rawId: string): Promise<{ id: number; mediaItemId: number } | null> {
  const id = parseId(rawId);
  if (id === null) return null;
  const [cut] = await db
    .select({ id: profileCuts.id, mediaItemId: profileCuts.mediaItemId })
    .from(profileCuts)
    .where(and(eq(profileCuts.id, id), eq(profileCuts.profileId, profileId(request))));
  return cut ?? null;
}

export async function cutRoutes(app: FastifyInstance): Promise<void> {
  const notFound = (reply: FastifyReply) => {
    reply.code(404);
    return { error: "Not found" };
  };

  app.get<{ Params: { id: string } }>("/api/media-items/:id/cuts", async (request, reply) => {
    const id = parseId(request.params.id);
    if (id === null || !(await itemReachable(request, id))) return notFound(reply);
    return { cuts: await listCuts(profileId(request), id) };
  });

  app.post<{ Params: { id: string } }>("/api/media-items/:id/cuts", async (request, reply) => {
    const id = parseId(request.params.id);
    if (id === null || !(await itemReachable(request, id))) return notFound(reply);
    return saveCut(request, reply, id, null);
  });

  app.put<{ Params: { id: string } }>("/api/cuts/:id", async (request, reply) => {
    const cut = await videoOfCut(request, request.params.id);
    if (!cut) return notFound(reply);
    return saveCut(request, reply, cut.mediaItemId, cut.id);
  });

  app.delete<{ Params: { id: string } }>("/api/cuts/:id", async (request, reply) => {
    const cut = await videoOfCut(request, request.params.id);
    if (!cut) return notFound(reply);
    await db.delete(profileCuts).where(eq(profileCuts.id, cut.id));
    return { cuts: await listCuts(profileId(request), cut.mediaItemId) };
  });
}
