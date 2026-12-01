// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import type { FastifyInstance } from "fastify";
import { profileId } from "../auth/profileContext.js";
import { getStashDbKey } from "../metadata/stashdb.js";
import { checkReleases, dismissRelease, lastChecked, releasesFor } from "../library/stashdbReleases.js";

const STASHDB_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** New releases on StashDB from who this profile follows (library/stashdbReleases.ts). */
export async function releaseRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/stashdb/releases", async (request) => ({
    configured: getStashDbKey() !== null,
    checkedAt: await lastChecked(),
    ...(await releasesFor(profileId(request))),
  }));

  // Owner only (auth/ownerRoutes.ts): it spends the owner's StashDB key.
  app.post("/api/stashdb/releases/check", async (_request, reply) => {
    if (!getStashDbKey()) {
      reply.code(400);
      return { error: "Set STASHDB_API_KEY on the server to use StashDB." };
    }
    return checkReleases();
  });

  app.put<{ Params: { sceneId: string } }>("/api/stashdb/releases/:sceneId/dismiss", async (request, reply) => {
    if (!STASHDB_ID.test(request.params.sceneId)) {
      reply.code(400);
      return { error: "That isn't a StashDB scene id." };
    }
    await dismissRelease(profileId(request), request.params.sceneId);
    return { ok: true };
  });
}
