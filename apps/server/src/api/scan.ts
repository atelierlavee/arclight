// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { desc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../db/client.js";
import { scanJobs } from "../db/schema.js";
import { isScanRunning, startScan } from "../scanner/pipeline.js";
import { logActivity } from "../activity/log.js";
import { artworkPending } from "../scanner/artworkQueue.js";
import { readyProgress } from "../library/getReady.js";
import { keepNames, planRenames } from "../library/syncNames.js";
import { isId } from "./mediaItemQueries.js";

/** Most files one Sync request renames or keeps. */
const MAX_SYNC_FILES = 20_000;

function fileIds(value: unknown): number[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.every(isId)) return null;
  return [...new Set(value as number[])].slice(0, MAX_SYNC_FILES);
}

export async function scanRoutes(app: FastifyInstance): Promise<void> {
  app.post("/api/scan", async (_request, reply) => {
    if (isScanRunning()) {
      reply.code(409);
      return { error: "A scan is already running" };
    }

    // startScan re-checks synchronously and throws if another request won
    // the race since the check above; that is still a 409, not a 500.
    let id: number;
    try {
      id = await startScan();
    } catch (err) {
      if (isScanRunning()) {
        reply.code(409);
        return { error: "A scan is already running" };
      }
      throw err;
    }
    await logActivity("scan", "Library scan started", { jobId: id });
    reply.code(202);
    return { id };
  });

  /**
   * What Sync would rename: every approved video whose file name on disk
   * differs from the one the app gives it, for the review shown before
   * anything changes. `offline` counts renames waiting for a drive that
   * isn't plugged in.
   */
  app.get("/api/sync/plan", async () => planRenames());

  /**
   * Sync: keeps the names in `keepIds` as they are, renames `renameIds`, then
   * scans as POST /api/scan does. Progress is polled through /api/scan/:id.
   */
  app.post<{ Body: { renameIds?: number[]; keepIds?: number[] } }>("/api/sync", async (request, reply) => {
    const body = (request.body ?? {}) as { renameIds?: unknown; keepIds?: unknown };
    const renameIds = fileIds(body.renameIds);
    const keepIds = fileIds(body.keepIds);
    if (renameIds === null || keepIds === null) {
      reply.code(400);
      return { error: "renameIds and keepIds must be lists of file ids" };
    }
    if (isScanRunning()) {
      reply.code(409);
      return { error: "A scan is already running" };
    }

    await keepNames(keepIds);
    let id: number;
    try {
      id = await startScan({ renameFileIds: renameIds });
    } catch (err) {
      if (isScanRunning()) {
        reply.code(409);
        return { error: "A scan is already running" };
      }
      throw err;
    }
    await logActivity("scan", "Library sync started", {
      jobId: id,
      renames: renameIds.length,
      kept: keepIds.length,
    });
    reply.code(202);
    return { id };
  });

  /**
   * The most recent scan, for the "What Changed" summary (§15).
   *
   * Registered before the `:id` route, and a static segment besides, so
   * "latest" is never parsed as a job id. A client that had to know the id
   * would have to have been the one that started the scan, which the summary
   * on a freshly-loaded page never was.
   */
  app.get("/api/scan/latest", async () => {
    const [job] = await db
      .select()
      .from(scanJobs)
      .orderBy(desc(scanJobs.id))
      .limit(1);
    // Null rather than a 404: "no scan has ever run" is an ordinary state on
    // a new install, not a failed lookup. artworkPending: posters and previews
    // still being built in the background since the scan. ready: how far the
    // slower reading of every video has got (library/getReady.ts).
    return { job: job ?? null, artworkPending: artworkPending(), ready: await readyProgress() };
  });

  app.get<{ Params: { id: string } }>("/api/scan/:id", async (request, reply) => {
    const id = Number(request.params.id);
    const [job] = await db.select().from(scanJobs).where(eq(scanJobs.id, id));
    if (!job) {
      reply.code(404);
      return { error: "Not found" };
    }
    return job;
  });
}
