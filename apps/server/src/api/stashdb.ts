// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { and, eq, inArray, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { db } from "../db/client.js";
import { mediaItems, performers, studios, tags } from "../db/schema.js";
import { deletePerformerImage, savePerformerImage } from "../media/performerImages.js";
import { logActivity } from "../activity/log.js";
import { serialized } from "../auth/serialize.js";
import { hiddenGate } from "../library/visibility.js";
import { applySync, previewSync, type SyncChoices } from "../library/stashdbSync.js";
import {
  downloadStashDbImage,
  fetchStashDbPerformer,
  fetchStashDbScene,
  getStashDbKey,
  searchStashDbPerformers,
  searchStashDbStudios,
  searchStashDbScenes,
  StashDbError,
} from "../metadata/stashdb.js";

/** A StashDB id: a UUID. */
const STASHDB_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The item, when it exists and this session may see it; null answers 404. */
async function reachableItem(request: FastifyRequest, rawId: unknown) {
  const id = Number(rawId);
  if (!Number.isInteger(id) || id <= 0) return null;
  const [item] = await db
    .select({ id: mediaItems.id, title: mediaItems.title, thumbnailFile: mediaItems.thumbnailFile })
    .from(mediaItems)
    .where(and(eq(mediaItems.id, id), hiddenGate(request)));
  return item ?? null;
}

/** Runs a StashDB call, answering its failures with their status and message. */
async function withStashDb<T>(reply: FastifyReply, run: (apiKey: string) => Promise<T>): Promise<T | { error: string }> {
  const apiKey = getStashDbKey();
  if (!apiKey) {
    reply.code(400);
    return { error: "Set STASHDB_API_KEY on the server to use StashDB." };
  }
  try {
    return await run(apiKey);
  } catch (err) {
    if (err instanceof StashDbError) {
      reply.code(err.status);
      return { error: err.message };
    }
    throw err;
  }
}

function cleanChoices(raw: unknown): SyncChoices {
  const body = (raw ?? {}) as Record<string, unknown>;
  const flag = (key: string) => body[key] === true;
  const strings = (key: string, max: number) =>
    Array.isArray(body[key])
      ? (body[key] as unknown[]).filter((v): v is string => typeof v === "string").slice(0, max)
      : [];
  return {
    title: flag("title"),
    details: flag("details"),
    date: flag("date"),
    cover: flag("cover"),
    studio: flag("studio"),
    network: flag("network"),
    profiles: flag("profiles"),
    chapters: flag("chapters"),
    performers: strings("performers", 50),
    tags: strings("tags", 200),
  };
}

type Named = { name: string; inLibrary: boolean };

/**
 * Marks which of these names already exist, case-insensitively. Applying a
 * scene can create performers, studios and tags that do not exist yet, which
 * should be a choice rather than a side effect, so the page needs to know.
 */
async function markExisting(
  table: typeof performers | typeof studios | typeof tags,
  names: string[],
): Promise<Map<string, boolean>> {
  if (names.length === 0) return new Map();
  const lowered = names.map((name) => name.toLowerCase());
  const rows = await db
    .select({ name: table.name })
    .from(table)
    .where(inArray(sql`lower(${table.name})`, lowered));
  const have = new Set(rows.map((row) => row.name.toLowerCase()));
  return new Map(names.map((name) => [name, have.has(name.toLowerCase())]));
}

/**
 * StashDB performer and scene lookups.
 *
 * The API key is read from the server's environment (STASHDB_API_KEY) and
 * never sent to the page — the page is only told whether one is set. Routes
 * are owner-only (auth/ownerRoutes.ts), since they spend the owner's key.
 */
export async function stashDbRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/stashdb", async () => ({ configured: getStashDbKey() !== null }));

  app.get<{ Querystring: { q?: string } }>("/api/stashdb/performers", async (request, reply) => {
    const term = request.query.q?.trim();
    if (!term || term.length > 200) {
      reply.code(400);
      return { error: "Give a name to look up." };
    }
    const apiKey = getStashDbKey();
    if (!apiKey) {
      reply.code(400);
      return { error: "Set STASHDB_API_KEY on the server to use StashDB." };
    }
    try {
      return { performers: await searchStashDbPerformers(apiKey, term) };
    } catch (err) {
      if (err instanceof StashDbError) {
        reply.code(err.status);
        return { error: err.message };
      }
      throw err;
    }
  });

  app.get<{ Querystring: { q?: string } }>("/api/stashdb/studios", async (request, reply) => {
    const term = request.query.q?.trim();
    if (!term || term.length > 200) {
      reply.code(400);
      return { error: "Give a name to look up." };
    }
    return withStashDb(reply, async (apiKey) => ({ studios: await searchStashDbStudios(apiKey, term) }));
  });

  /**
   * Links a studio to its StashDB entry, or unlinks it with stashdbId null.
   * Until now only a video sync linked a studio; this makes the studio
   * filters on Wanted and the calendar exact rather than by name.
   */
  app.post<{ Params: { id: string }; Body: { stashdbId?: unknown } | undefined }>(
    "/api/studios/:id/stashdb",
    async (request, reply) => {
      const id = Number(request.params.id);
      const [studio] = await db.select({ id: studios.id, name: studios.name }).from(studios).where(eq(studios.id, id));
      if (!studio) {
        reply.code(404);
        return { error: "Not found" };
      }
      const stashdbId = request.body?.stashdbId;
      if (stashdbId !== null && (typeof stashdbId !== "string" || !STASHDB_ID.test(stashdbId))) {
        reply.code(400);
        return { error: "stashdbId must be a StashDB studio id, or null to unlink" };
      }
      if (stashdbId !== null) {
        const [taken] = await db
          .select({ id: studios.id, name: studios.name })
          .from(studios)
          .where(eq(studios.stashdbId, stashdbId));
        if (taken && taken.id !== id) {
          reply.code(409);
          return { error: `That StashDB studio is already linked to ${taken.name}.` };
        }
      }
      await db.update(studios).set({ stashdbId }).where(eq(studios.id, id));
      await logActivity("metadata", stashdbId ? `Linked "${studio.name}" to StashDB` : `Unlinked "${studio.name}" from StashDB`);
      return { ok: true, stashdbId };
    },
  );

  app.get<{ Querystring: { q?: string } }>("/api/stashdb/scenes", async (request, reply) => {
    const term = request.query.q?.trim();
    if (!term || term.length > 300) {
      reply.code(400);
      return { error: "Give a title to look up." };
    }
    const apiKey = getStashDbKey();
    if (!apiKey) {
      reply.code(400);
      return { error: "Set STASHDB_API_KEY on the server to use StashDB." };
    }
    try {
      const found = await searchStashDbScenes(apiKey, term);
      const names = (pick: (scene: (typeof found)[number]) => string[]) => [
        ...new Set(found.flatMap(pick)),
      ];
      const [havePerformers, haveStudios, haveTags] = await Promise.all([
        markExisting(performers, names((scene) => scene.performers)),
        markExisting(studios, names((scene) => (scene.studio ? [scene.studio] : []))),
        markExisting(tags, names((scene) => scene.tags)),
      ]);
      const mark = (have: Map<string, boolean>) => (name: string): Named => ({
        name,
        inLibrary: have.get(name) ?? false,
      });
      return {
        scenes: found.map((scene) => ({
          ...scene,
          studio: scene.studio ? mark(haveStudios)(scene.studio) : null,
          performers: scene.performers.map(mark(havePerformers)),
          tags: scene.tags.map(mark(haveTags)),
        })),
      };
    } catch (err) {
      if (err instanceof StashDbError) {
        reply.code(err.status);
        return { error: err.message };
      }
      throw err;
    }
  });

  /**
   * One scene in full, with what the library already has of it: what the
   * sync dialog's review step shows. `itemId` says which video it is for, so
   * performers and tags already on it are marked.
   */
  // :sceneId, not :id — every :id in this app is a numeric row id (see
  // buildApp's preValidation), and a StashDB id is a UUID.
  app.get<{ Params: { sceneId: string }; Querystring: { itemId?: string } }>(
    "/api/stashdb/scenes/:sceneId",
    async (request, reply) => {
      if (!STASHDB_ID.test(request.params.sceneId)) {
        reply.code(400);
        return { error: "That isn't a StashDB scene id." };
      }
      let itemId: number | null = null;
      if (request.query.itemId !== undefined) {
        const item = await reachableItem(request, request.query.itemId);
        if (!item) {
          reply.code(404);
          return { error: "Not found" };
        }
        itemId = item.id;
      }
      return withStashDb(reply, async (apiKey) => {
        const scene = await fetchStashDbScene(apiKey, request.params.sceneId);
        return { scene, library: await previewSync(scene, itemId) };
      });
    },
  );

  /**
   * Syncs a video from a StashDB scene: what is ticked in `choices`, and the
   * link to the scene itself. Only the scene id comes from the page; the
   * scene is fetched again here, so nothing the page sends is taken as data.
   */
  app.post<{ Params: { id: string }; Body: { sceneId?: unknown; choices?: unknown } | undefined }>(
    "/api/media-items/:id/sync",
    async (request, reply) =>
      serialized(`sync:${request.params.id}`, async () => {
        const item = await reachableItem(request, request.params.id);
        if (!item) {
          reply.code(404);
          return { error: "Not found" };
        }
        const sceneId = request.body?.sceneId;
        if (typeof sceneId !== "string" || !STASHDB_ID.test(sceneId)) {
          reply.code(400);
          return { error: "sceneId must be a StashDB scene id" };
        }
        const choices = cleanChoices(request.body?.choices);
        return withStashDb(reply, async (apiKey) => {
          const scene = await fetchStashDbScene(apiKey, sceneId);
          return applySync(item, scene, choices);
        });
      }),
  );

  // A performer by StashDB id: what a linked performer's lookup opens on.
  app.get<{ Params: { stashdbId: string } }>("/api/stashdb/performers/:stashdbId", async (request, reply) => {
    if (!STASHDB_ID.test(request.params.stashdbId)) {
      reply.code(400);
      return { error: "That isn't a StashDB performer id." };
    }
    return withStashDb(reply, async (apiKey) => ({
      performer: await fetchStashDbPerformer(apiKey, request.params.stashdbId),
    }));
  });

  /**
   * Links a performer to their StashDB entry, and with `photo` also takes
   * StashDB's photo as theirs. The facts go through PATCH /api/performers/:id
   * as before; this is the part that needs StashDB itself.
   */
  app.post<{ Params: { id: string }; Body: { stashdbId?: unknown; photo?: unknown } | undefined }>(
    "/api/performers/:id/stashdb",
    async (request, reply) =>
      serialized(`image:${request.params.id}`, async () => {
        const id = Number(request.params.id);
        const [performer] = await db.select().from(performers).where(eq(performers.id, id));
        if (!performer) {
          reply.code(404);
          return { error: "Not found" };
        }
        const stashdbId = request.body?.stashdbId;
        if (typeof stashdbId !== "string" || !STASHDB_ID.test(stashdbId)) {
          reply.code(400);
          return { error: "stashdbId must be a StashDB performer id" };
        }
        const [taken] = await db.select({ id: performers.id, name: performers.name }).from(performers).where(eq(performers.stashdbId, stashdbId));
        if (taken && taken.id !== id) {
          reply.code(409);
          return { error: `That StashDB performer is already linked to ${taken.name}.` };
        }
        return withStashDb(reply, async (apiKey) => {
          let photo = false;
          if (request.body?.photo === true) {
            const source = await fetchStashDbPerformer(apiKey, stashdbId);
            if (!source.image) {
              reply.code(404);
              return { error: "StashDB has no photo for this performer." };
            }
            let fileName: string;
            try {
              fileName = await savePerformerImage(await downloadStashDbImage(source.image), id, "avatar");
            } catch (err) {
              if (err instanceof StashDbError) throw err;
              reply.code(502);
              return { error: "StashDB's photo could not be read as an image." };
            }
            await db.update(performers).set({ imageFile: fileName }).where(eq(performers.id, id));
            await deletePerformerImage(performer.imageFile);
            photo = true;
          }
          await db.update(performers).set({ stashdbId }).where(eq(performers.id, id));
          if (photo) await logActivity("performer", `Photo for "${performer.name}" set from StashDB`);
          return { ok: true, photo };
        });
      }),
  );
}
