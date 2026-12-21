// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import type { FastifyInstance } from "fastify";
import { db } from "../db/client.js";
import { activityEvents } from "../db/schema.js";
import { listActivity } from "../activity/log.js";
import { privacyLocked } from "../auth/privacyUnlock.js";
import { profileId } from "../auth/profileContext.js";
import { deleteAllChats } from "../ai/ask/chats.js";

export async function activityRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Querystring: { limit?: string; type?: string } }>(
    "/api/activity",
    async (request) => ({
      events: await listActivity(
        Number(request.query.limit ?? 200),
        request.query.type || undefined,
      ),
    }),
  );

  // Wiping the log erases the record of everything else that happened —
  // including restores and deletions — so it needs the same proof they do.
  app.delete("/api/activity", async (request, reply) => {
    if (await privacyLocked(request, reply)) return reply;
    await db.delete(activityEvents);
    // Clearing the record of what happened clears this profile's Ask chats
    // too: they say at least as much. (Only the owner reaches this route.)
    await deleteAllChats(profileId(request));
    return { ok: true };
  });
}
