// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import type { FastifyInstance } from "fastify";
import { profileId } from "../auth/profileContext.js";
import { getProfileSetting, setProfileSetting } from "../library/profileSettings.js";
import { logActivity } from "../activity/log.js";

const ACHIEVEMENTS_KEY = "achievements";

/**
 * When each badge was first unlocked.
 *
 * The badges themselves are worked out in the browser from /api/insights —
 * streaks and "night owl" depend on the viewer's time zone — so the server
 * only keeps the record of what has already been announced. That is what
 * lets an unlock toast fire exactly once, on whichever device sees it first.
 *
 * `seeded` is false until the first save. The client uses it to record the
 * badges that were already earned before this existed without toasting
 * every one of them at once.
 */
export type AchievementRecord = {
  unlocked: Record<string, string>;
  seeded: boolean;
  /**
   * Bronze (1), silver (2) or gold (3) by id, as the browser reports it, for
   * ranks and seasons: a gold trophy is worth more sin. Optional because
   * trophies recorded before tiers were sent have none; they count as bronze.
   */
  tiers?: Record<string, number>;
};

// Completionist ids carry a studio name, so ids are free text — bounded,
// not patterned.
const MAX_ID_LENGTH = 200;
const MAX_IDS_PER_SAVE = 500;
const MAX_STORED = 5000;

export async function getAchievements(profile: number): Promise<AchievementRecord> {
  const value = (await getProfileSetting(profile, ACHIEVEMENTS_KEY)) as Partial<AchievementRecord> | null;
  // Re-validated on read: a hand-edited row keeps only well-formed entries.
  const unlocked: Record<string, string> = {};
  if (value?.unlocked && typeof value.unlocked === "object") {
    for (const [id, at] of Object.entries(value.unlocked)) {
      if (typeof at === "string" && !Number.isNaN(Date.parse(at))) unlocked[id] = at;
    }
  }
  const tiers: Record<string, number> = {};
  if (value?.tiers && typeof value.tiers === "object") {
    for (const [id, tier] of Object.entries(value.tiers)) {
      if (tier === 1 || tier === 2 || tier === 3) tiers[id] = tier;
    }
  }
  return { unlocked, seeded: value?.seeded === true, ...(Object.keys(tiers).length > 0 ? { tiers } : {}) };
}

/**
 * Records ids not seen before, stamped now. An id already recorded keeps its
 * original date, so a second device reporting the same badge changes nothing.
 */
export async function recordUnlocks(
  profile: number,
  ids: string[],
  // Only the owner's badges go in the log: it's library-wide and the owner
  // reads it, and another profile's progress is its own.
  logIt = false,
  reportedTiers: Record<string, number> = {},
): Promise<AchievementRecord> {
  const current = await getAchievements(profile);
  const now = new Date().toISOString();
  const unlocked = { ...current.unlocked };
  const fresh: string[] = [];
  for (const id of ids) {
    if (Object.keys(unlocked).length >= MAX_STORED) break;
    if (!(id in unlocked)) {
      unlocked[id] = now;
      fresh.push(id);
    }
  }
  const tiers = { ...(current.tiers ?? {}) };
  for (const [id, tier] of Object.entries(reportedTiers)) {
    if ((tier === 1 || tier === 2 || tier === 3) && id in unlocked) tiers[id] = tier;
  }
  const value: AchievementRecord = { unlocked, seeded: true, ...(Object.keys(tiers).length > 0 ? { tiers } : {}) };
  await setProfileSetting(profile, ACHIEVEMENTS_KEY, value);
  // Not on the first save: that one records badges earned before tracking
  // existed, silently, and the log should stay as quiet as the toasts do.
  // Badge titles are worked out in the browser, so the id is what's here.
  if (logIt && current.seeded) {
    for (const id of fresh) {
      // "first-watch" → "First watch": the id is all the server has.
      const name = id.replace(/[-_]+/g, " ").replace(/^./, (c) => c.toUpperCase());
      await logActivity("achievement", `Achievement unlocked: ${name}`, { id });
    }
  }
  return value;
}

export async function achievementRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/achievements", async (request) => getAchievements(profileId(request)));

  app.post<{ Body: { ids?: unknown; tiers?: unknown } }>("/api/achievements/unlock", async (request, reply) => {
    const ids = request.body?.ids;
    const rawTiers = request.body?.tiers;
    if (
      !Array.isArray(ids) ||
      ids.length > MAX_IDS_PER_SAVE ||
      !ids.every((id) => typeof id === "string" && id.length > 0 && id.length <= MAX_ID_LENGTH)
    ) {
      reply.code(400);
      return { error: `ids must be up to ${MAX_IDS_PER_SAVE} non-empty strings` };
    }
    // Optional, and only well-formed entries are kept: a missing or odd tier
    // just leaves that trophy counting as bronze.
    const tiers: Record<string, number> = {};
    if (rawTiers && typeof rawTiers === "object" && !Array.isArray(rawTiers)) {
      for (const [id, tier] of Object.entries(rawTiers).slice(0, MAX_STORED)) {
        if (id.length <= MAX_ID_LENGTH && (tier === 1 || tier === 2 || tier === 3)) tiers[id] = tier;
      }
    }
    return recordUnlocks(profileId(request), ids as string[], request.profile?.isOwner === true, tiers);
  });
}
