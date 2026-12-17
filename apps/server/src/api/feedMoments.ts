// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import type { FastifyInstance } from "fastify";
import { db } from "../db/client.js";
import { performers } from "../db/schema.js";
import { eq, sql } from "drizzle-orm";
import { profileId } from "../auth/profileContext.js";
import { albumMoments, performerMoments, type Moment } from "../library/feedMoments.js";
import { currentMuse, museLine } from "../library/muse.js";
import { weekWindow } from "./quests.js";

/** Most moments the Feed shows at once. */
const MAX_MOMENTS = 12;

/**
 * The browser's own date, so a birthday lands on the viewer's day rather than
 * the server's. Anything more than a day from the server's clock is refused:
 * a hand-made request shouldn't be able to ask for any day it likes.
 */
export function viewerToday(value: unknown, now = new Date()): string | null {
  const serverDay = now.toISOString().slice(0, 10);
  if (value === undefined) return serverDay;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = Date.parse(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed)) return null;
  const gap = Math.abs(parsed - Date.parse(`${serverDay}T00:00:00Z`));
  return gap <= 86_400_000 ? value : null;
}

const ORDER: Record<Moment["kind"], number> = { muse: 0, birthday: 1, debut: 2, milestone: 3, album: 4 };

export async function feedMomentRoutes(app: FastifyInstance): Promise<void> {
  /**
   * The Feed's moments for today: this week's muse, then birthdays, first-scene
   * anniversaries, milestones and new photo sets. See library/feedMoments.ts.
   */
  app.get<{ Querystring: { today?: string; start?: string; week?: string } }>(
    "/api/feed/moments",
    async (request, reply) => {
      const profile = profileId(request);
      const today = viewerToday(request.query.today);
      const window = weekWindow(request.query, new Date());
      if (!today || !window) {
        reply.code(400);
        return { error: "today, start and week must be the viewer's own" };
      }

      const moments: Moment[] = [];
      const muse = await currentMuse(profile, window);
      if (muse) {
        const [performer] = await db
          .select({ id: performers.id, name: performers.name, hasImage: sql<boolean>`(${performers.imageFile} is not null)` })
          .from(performers)
          .where(eq(performers.id, muse.performerId));
        if (performer) {
          moments.push({
            kind: "muse",
            key: `muse:${muse.week}:${performer.id}`,
            at: muse.start,
            performer,
            line: museLine(muse.week, performer.id),
          });
        }
      }
      moments.push(...(await performerMoments(profile, today)));
      moments.push(...(await albumMoments(profile)));

      moments.sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || b.at.localeCompare(a.at));
      return { moments: moments.slice(0, MAX_MOMENTS) };
    },
  );
}
