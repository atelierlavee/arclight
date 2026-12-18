// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { and, asc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../db/client.js";
import { fireMarks, mediaItems } from "../db/schema.js";
import { decoyGate, itemReachable } from "../library/visibility.js";
import { profileId } from "../auth/profileContext.js";

/**
 * The fire button: "this is hot", marked mid-scene with one key.
 *
 * Deliberately light — no label, no note, no activity log entry — because
 * it is pressed in the moment, often several times in one scene, and a log line per press would bury everything else. One row per
 * press: the seek bar draws their density, Best bits ranks by it, and the
 * sin system counts them.
 */

/**
 * The most one video keeps per profile. Far past real use; a ceiling so a
 * held-down key or a script can't make every player load slower. Presses past
 * it are accepted and dropped, which is invisible in a heat strip that's
 * already full.
 */
const MAX_PER_ITEM = 500;

const columns = {
  id: fireMarks.id,
  positionSeconds: fireMarks.positionSeconds,
  createdAt: fireMarks.createdAt,
};

export async function fireMarkRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Params: { id: string } }>("/api/media-items/:id/fire-marks", async (request, reply) => {
    const id = Number(request.params.id);
    // 404 like the item's detail, so the decoy cannot read marks by id.
    if (!(await itemReachable(request, id))) {
      reply.code(404);
      return { error: "Not found" };
    }
    const marks = await db
      .select(columns)
      .from(fireMarks)
      .where(and(eq(fireMarks.mediaItemId, id), eq(fireMarks.profileId, profileId(request))))
      .orderBy(asc(fireMarks.positionSeconds), asc(fireMarks.id))
      .limit(MAX_PER_ITEM);
    return { marks };
  });

  app.post<{ Params: { id: string }; Body: { positionSeconds?: unknown } }>(
    "/api/media-items/:id/fire-marks",
    async (request, reply) => {
      const id = Number(request.params.id);
      const positionSeconds = (request.body as { positionSeconds?: unknown } | undefined)?.positionSeconds;
      if (typeof positionSeconds !== "number" || !Number.isFinite(positionSeconds) || positionSeconds < 0) {
        reply.code(400);
        return { error: "positionSeconds must be a number of seconds, 0 or more" };
      }
      const [item] = await db
        .select({ durationSeconds: mediaItems.durationSeconds })
        .from(mediaItems)
        .where(and(eq(mediaItems.id, id), decoyGate(request)));
      if (!item) {
        reply.code(404);
        return { error: "Not found" };
      }
      const profile = profileId(request);
      const existing = await db
        .select({ id: fireMarks.id })
        .from(fireMarks)
        .where(and(eq(fireMarks.mediaItemId, id), eq(fireMarks.profileId, profile)))
        .limit(MAX_PER_ITEM);
      if (existing.length >= MAX_PER_ITEM) {
        reply.code(200);
        return { id: null, positionSeconds: Math.floor(positionSeconds), createdAt: null };
      }

      // Clamped to the length: the last frame reports a time a hair past the end,
      // and a mark past 100% would hang off the end of the seek bar.
      const whole = Math.floor(positionSeconds);
      const position = item.durationSeconds != null ? Math.min(whole, item.durationSeconds) : whole;
      const [created] = await db
        .insert(fireMarks)
        .values({ profileId: profile, mediaItemId: id, positionSeconds: position })
        .returning(columns);
      reply.code(201);
      return created;
    },
  );

  // Undo: the toast's button removes the mark it just made.
  app.delete<{ Params: { id: string } }>("/api/fire-marks/:id", async (request, reply) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      reply.code(400);
      return { error: "id must be a positive whole number" };
    }
    const removed = await db
      .delete(fireMarks)
      .where(and(eq(fireMarks.id, id), eq(fireMarks.profileId, profileId(request))))
      .returning({ id: fireMarks.id });
    if (removed.length === 0) {
      reply.code(404);
      return { error: "Not found" };
    }
    return { ok: true };
  });
}
