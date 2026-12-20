// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import type { FastifyInstance } from "fastify";
import { cleanCover, getCover, saveCover } from "../library/disguise.js";

/**
 * The cover app's contents (library/disguise.ts). The disguise itself is
 * always on and travels on GET /api/auth/status.
 */
export async function disguiseRoutes(app: FastifyInstance): Promise<void> {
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
