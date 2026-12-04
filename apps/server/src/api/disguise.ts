// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import type { FastifyInstance } from "fastify";
import { cleanCover, cleanDisguise, getCover, saveCover, setDisguise } from "../library/disguise.js";
import { logActivity } from "../activity/log.js";

/**
 * The disguise (owner only) and the cover app's contents (library/disguise.ts).
 * The disguise itself is read from GET /api/auth/status, which every screen
 * already asks for, signed in or not.
 */
export async function disguiseRoutes(app: FastifyInstance): Promise<void> {
  app.put("/api/disguise", async (request, reply) => {
    const disguise = cleanDisguise(request.body);
    if (!disguise) {
      reply.code(400);
      return { error: "Choose a disguise, and give a custom one a name." };
    }
    await setDisguise(disguise);
    await logActivity("privacy", disguise.kind === "none" ? "Disguise turned off" : "Disguise changed");
    return { disguise };
  });

  // The cover's notes and city: what the decoy (and the panic key) shows.
  app.get("/api/cover", async () => getCover());

  app.put("/api/cover", async (request) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const patch = cleanCover(body);
    return saveCover({
      ...("notes" in body ? { notes: patch.notes } : {}),
      ...("city" in body ? { city: patch.city } : {}),
    });
  });
}
