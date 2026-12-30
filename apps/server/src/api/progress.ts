// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import type { FastifyInstance } from "fastify";
import { serialized } from "../auth/serialize.js";
import { isDecoy, profileId } from "../auth/profileContext.js";
import { acknowledge, chooseFinish, progressFor, stoppedOnTime } from "../library/sin.js";

/**
 * Ranks and seasons (library/sin.ts), per profile.
 *
 * A decoy session gets `{ hidden: true }` and nothing else: the decoy library
 * is meant to look untouched, and a rank — even "Curious" — says somebody has
 * been here. Its writes are refused for the same reason.
 *
 * Everything runs one at a time per profile: the sync writes the ledger and
 * the state, and two tabs loading together would otherwise race on the
 * curate baseline and announce the same rank-up twice.
 */
export async function progressRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/progress", async (request) => {
    if (isDecoy(request)) return { hidden: true };
    const profile = profileId(request);
    return serialized(`sin:${profile}`, async () => ({ hidden: false, ...(await progressFor(profile)) }));
  });

  // The page has shown the reveal, rank-up, level-up and unlock moments.
  app.post("/api/progress/ack", async (request, reply) => {
    if (isDecoy(request)) {
      reply.code(404);
      return { error: "Not found" };
    }
    const profile = profileId(request);
    await serialized(`sin:${profile}`, () => acknowledge(profile));
    return { ok: true };
  });

  // The session timer ran out and they stopped there (web: SessionTimer.tsx).
  app.post("/api/progress/stopped-on-time", async (request, reply) => {
    if (isDecoy(request)) {
      reply.code(404);
      return { error: "Not found" };
    }
    const profile = profileId(request);
    return { points: await serialized(`sin:${profile}`, () => stoppedOnTime(profile)) };
  });

  app.post<{ Body: { finish?: unknown } }>("/api/progress/finish", async (request, reply) => {
    if (isDecoy(request)) {
      reply.code(404);
      return { error: "Not found" };
    }
    const finish = request.body?.finish;
    if (finish !== null && (typeof finish !== "string" || finish.length > 64)) {
      reply.code(400);
      return { error: "finish must be a reward id or null" };
    }
    const profile = profileId(request);
    const ok = await serialized(`sin:${profile}`, () => chooseFinish(profile, finish as string | null));
    if (!ok) {
      reply.code(409);
      return { error: "That finish isn't unlocked yet" };
    }
    return { ok: true, finish };
  });
}
