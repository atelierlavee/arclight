// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import type { FastifyInstance } from "fastify";
import { profileId } from "../auth/profileContext.js";
import { getStashDbKey } from "../metadata/stashdb.js";
import { checkReleases, lastChecked, releasesFor } from "../library/stashdbReleases.js";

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
}
