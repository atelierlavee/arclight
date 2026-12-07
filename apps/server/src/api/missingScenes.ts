// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import type { FastifyInstance } from "fastify";
import { profileId } from "../auth/profileContext.js";
import { getStashDbKey, StashDbError } from "../metadata/stashdb.js";
import { missingForLibrary, missingForPerformer, refreshAllCatalogues, wantedSummary } from "../library/missingScenes.js";
import { calendarFor, followFromStashDb, suggestedPerformers } from "../library/stashdbDiscover.js";

const STASHDB_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** StashDB scenes of your performers that you don't have (library/missingScenes.ts). */
export async function missingSceneRoutes(app: FastifyInstance): Promise<void> {
  // ?studios=all lists every studio's scenes, not only those you collect.
  app.get<{ Params: { id: string }; Querystring: { studios?: string } }>("/api/performers/:id/missing-scenes", async (request, reply) => {
    try {
      const allStudios = request.query.studios === "all";
      return {
        configured: getStashDbKey() !== null,
        ...(await missingForPerformer(profileId(request), Number(request.params.id), { allStudios })),
      };
    } catch (error) {
      // StashDB being down shouldn't break the performer page: say so, show nothing.
      if (error instanceof StashDbError) {
        reply.code(502);
        return { error: error.message };
      }
      throw error;
    }
  });

  app.get("/api/stashdb/missing", async (request) => ({
    configured: getStashDbKey() !== null,
    ...(await missingForLibrary(profileId(request))),
  }));

  // For the notification bell: Wanted scenes out in the last two weeks.
  app.get("/api/stashdb/missing/summary", async (request) => wantedSummary(profileId(request)));

  // Releases from who this profile follows, by day (library/stashdbDiscover.ts).
  app.get("/api/stashdb/calendar", async (request) => ({
    configured: getStashDbKey() !== null,
    ...(await calendarFor(profileId(request))),
  }));

  // Who most often appears with who this profile follows.
  app.get("/api/stashdb/suggested-performers", async (request) => ({
    performers: await suggestedPerformers(profileId(request)),
  }));

  // Owner only (auth/ownerRoutes.ts): it can add a performer to the library
  // and spends the owner's key. Someone already here is followed through
  // PUT /api/performers/:id/follow, by any profile.
  app.post<{ Params: { stashdbId: string } }>("/api/stashdb/performers/:stashdbId/follow", async (request, reply) => {
    if (!STASHDB_ID.test(request.params.stashdbId)) {
      reply.code(400);
      return { error: "That isn't a StashDB performer id." };
    }
    const apiKey = getStashDbKey();
    if (!apiKey) {
      reply.code(400);
      return { error: "Set STASHDB_API_KEY on the server to use StashDB." };
    }
    try {
      return await followFromStashDb(profileId(request), apiKey, request.params.stashdbId);
    } catch (error) {
      if (error instanceof StashDbError) {
        reply.code(error.status);
        return { error: error.message };
      }
      throw error;
    }
  });

  // Owner only (auth/ownerRoutes.ts): it spends the owner's StashDB key.
  app.post("/api/stashdb/missing/refresh", async (_request, reply) => {
    if (!getStashDbKey()) {
      reply.code(400);
      return { error: "Set STASHDB_API_KEY on the server to use StashDB." };
    }
    return refreshAllCatalogues({ force: true });
  });
}
