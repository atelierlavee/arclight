// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../db/client.js";
import { mapClusters, mapMeta } from "../db/schema.js";
import { profileId } from "../auth/profileContext.js";
import { visibleItemsSql } from "../library/visibility.js";
import { buildMap, mapBuilding } from "../library/map.js";
import { tasteFor } from "../library/taste.js";
import { parseId } from "./mediaItemQueries.js";

/** Matches a highlight search offers, per kind. */
const MATCHES_MAX = 6;

/**
 * The library map (library/map.ts): the layout as this profile may see it,
 * with its own watched state and taste; highlighting a muse, tag or studio;
 * and the owner's renaming and rebuilding.
 */
export async function mapRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/map", async (request) => {
    const profile = profileId(request);
    const [meta] = await db.select().from(mapMeta);
    const canEdit = request.profile?.isOwner === true;
    if (!meta) return { ready: false, building: mapBuilding(), builtAt: null, source: null, canEdit, points: [], regions: [] };

    const { rows } = await db.execute<{
      id: number;
      x: number;
      y: number;
      cluster: number;
      title: string;
      thumbnail_file: string | null;
      duration: number | null;
      watched: boolean;
    }>(sql`
      select mp.media_item_id as id, mp.x, mp.y, mp.cluster, mi.title, mi.thumbnail_file,
        mi.duration_seconds as duration, (ps.completed_at is not null) as watched
      from map_points mp
      join media_items mi on mi.id = mp.media_item_id
      left join playback_states ps on ps.media_item_id = mi.id and ps.profile_id = ${profile}
      where ${visibleItemsSql("mi", profile)}
      order by mp.media_item_id`);

    const taste = await tasteFor(profile);
    const points = rows.map((r) => ({
      id: r.id,
      x: r.x,
      y: r.y,
      region: r.cluster,
      title: r.title,
      thumbnailFile: r.thumbnail_file,
      durationSeconds: r.duration,
      watched: r.watched,
      taste: taste.ready ? Math.round((taste.scores.get(r.id) ?? 0) * 100) / 100 : null,
    }));

    // Regions as this profile sees them: only what it may see counts towards
    // a region's size and middle, and an emptied region is left off.
    const clusters = await db.select().from(mapClusters);
    const regions = clusters
      .map((c) => {
        const members = points.filter((p) => p.region === c.id);
        if (members.length === 0) return null;
        const watched = members.filter((p) => p.watched).length;
        const tasted = members.filter((p) => p.taste !== null);
        return {
          id: c.id,
          name: c.customName ?? c.name,
          x: members.reduce((s, p) => s + p.x, 0) / members.length,
          y: members.reduce((s, p) => s + p.y, 0) / members.length,
          size: members.length,
          watchedShare: watched / members.length,
          taste: tasted.length ? tasted.reduce((s, p) => s + (p.taste ?? 0), 0) / tasted.length : null,
        };
      })
      .filter((r) => r !== null);

    return {
      ready: true,
      building: mapBuilding(),
      builtAt: meta.builtAt,
      source: meta.source,
      canEdit,
      points,
      regions,
    };
  });

  // Lights up a muse, tag or studio: the best match by name, and its videos.
  app.get<{ Querystring: { q?: string } }>("/api/map/highlight", async (request) => {
    const profile = profileId(request);
    const q = (request.query.q ?? "").trim();
    if (q.length < 2) return { matches: [], match: null, ids: [] };
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const { rows } = await db.execute<{ kind: "muse" | "tag" | "studio"; id: number; name: string }>(sql`
      (select 'muse' as kind, id, name from performers where name ilike ${like} order by (lower(name) = lower(${q})) desc, length(name) limit ${MATCHES_MAX})
      union all
      (select 'tag' as kind, id, name from tags where name ilike ${like} order by (lower(name) = lower(${q})) desc, length(name) limit ${MATCHES_MAX})
      union all
      (select 'studio' as kind, id, name from studios where name ilike ${like} order by (lower(name) = lower(${q})) desc, length(name) limit ${MATCHES_MAX})`);
    if (rows.length === 0) return { matches: [], match: null, ids: [] };
    const exact = rows.find((r) => r.name.toLowerCase() === q.toLowerCase());
    const match = exact ?? [...rows].sort((a, b) => a.name.length - b.name.length)[0];
    const members =
      match.kind === "muse"
        ? sql`select media_item_id as id from media_item_performers where performer_id = ${match.id}`
        : match.kind === "tag"
          ? sql`select media_item_id as id from media_item_tags where tag_id = ${match.id}`
          : sql`select id from media_items where studio_id = ${match.id}`;
    const ids = await db.execute<{ id: number }>(sql`
      select mi.id from media_items mi join map_points mp on mp.media_item_id = mi.id
      where mi.id in (${members}) and ${visibleItemsSql("mi", profile)}`);
    return { matches: rows, match, ids: ids.rows.map((r) => r.id) };
  });

  app.patch<{ Params: { id: string }; Body: { name?: unknown } }>("/api/map/regions/:id", async (request, reply) => {
    const id = parseId(request.params.id);
    const raw = request.body?.name;
    if (id === null) {
      reply.code(404);
      return { error: "Not found" };
    }
    if (raw !== null && (typeof raw !== "string" || raw.trim().length === 0 || raw.trim().length > 40)) {
      reply.code(400);
      return { error: "name must be 1–40 characters, or null to go back to the given name" };
    }
    const updated = await db
      .update(mapClusters)
      .set({ customName: raw === null ? null : raw.trim() })
      .where(sql`${mapClusters.id} = ${id}`)
      .returning();
    if (updated.length === 0) {
      reply.code(404);
      return { error: "Not found" };
    }
    return { id, name: updated[0].customName ?? updated[0].name };
  });

  // Lays the map out again now, rather than waiting for the background check.
  app.post("/api/map/rebuild", async () => {
    if (!mapBuilding()) void buildMap().catch((error) => console.error("Library map:", error));
    return { building: true };
  });
}
