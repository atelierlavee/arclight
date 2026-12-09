// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { and, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { db } from "../db/client.js";
import {
  performers,
  profilePerformerState,
  profileStudioState,
  stashdbReleases,
  stashdbScenes,
  studios,
} from "../db/schema.js";
import { downloadStashDbImage, fetchStashDbPerformer, isListedPerformer } from "../metadata/stashdb.js";
import { savePerformerImage } from "../media/performerImages.js";
import { normalizeName } from "../scanner/performerNames.js";
import { setPerformerFollowed } from "./following.js";
import { collectedStudios, followedPerformers, ownershipCheck, refreshCatalogue } from "./missingScenes.js";

/**
 * Looking outward from who you follow, with what StashDB has already told us
 * (the catalogues and new releases kept by library/missingScenes.ts and
 * library/stashdbReleases.ts). Nothing here asks StashDB anything, except
 * following someone who isn't in the library yet.
 */

const today = () => new Date().toISOString().slice(0, 10);
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
const anyOf = (ids: string[]) => sql`array[${sql.join(ids.map((id) => sql`${id}`), sql`, `)}]::text[]`;

/** How far back the calendar goes: six months, and the rest of the month it starts in. */
const CALENDAR_DAYS = 186;
const CALENDAR_LIMIT = 600;

export type CalendarScene = {
  sceneId: string;
  title: string | null;
  date: string;
  image: string | null;
  url: string;
  studio: string | null;
  performers: string[];
  /** Already in the library, as Wanted decides it. */
  owned: boolean;
  /** When the daily release check first found it, for "new since you looked"; null for older catalogue scenes. */
  foundAt: string | null;
  /** Who it is on the calendar for: the followed performers in it, and its studio if that is followed. */
  sources: string[];
};

/** The StashDB ids of the studios this profile follows (that are linked). */
async function followedStudioIds(profileId: number): Promise<string[]> {
  const rows = await db
    .select({ stashdbId: studios.stashdbId })
    .from(profileStudioState)
    .innerJoin(studios, eq(studios.id, profileStudioState.studioId))
    .where(
      and(
        eq(profileStudioState.profileId, profileId),
        isNotNull(profileStudioState.followedAt),
        isNotNull(studios.stashdbId),
      ),
    );
  return rows.map((row) => row.stashdbId!);
}

/**
 * Releases from who this profile follows, performers and studios, from six
 * months ago to as far ahead as StashDB lists, newest first. Scenes you have
 * are kept and marked, unlike Wanted: this is what came out, not a shopping
 * list.
 */
export async function calendarFor(profileId: number): Promise<{ following: boolean; scenes: CalendarScene[] }> {
  const followed = await followedPerformers(profileId);
  const performerIds = followed.map((p) => p.stashdbId!);
  const performerNames = new Map(followed.map((p) => [p.stashdbId!, p.name]));
  const studioIds = await followedStudioIds(profileId);
  if (performerIds.length === 0 && studioIds.length === 0) return { following: false, scenes: [] };

  const since = daysAgo(CALENDAR_DAYS);
  const fromFollowed = (table: typeof stashdbScenes | typeof stashdbReleases) =>
    and(
      sql`${table.date} >= ${since}`,
      sql`(${sql.join(
        [
          ...(performerIds.length ? [sql`${table.performerStashdbIds} ?| ${anyOf(performerIds)}`] : []),
          ...(studioIds.length ? [inArray(table.studioStashdbId, studioIds)] : []),
        ],
        sql` or `,
      )})`,
    );

  const rows = new Map<string, typeof stashdbScenes.$inferSelect | typeof stashdbReleases.$inferSelect>();
  const foundAt = new Map<string, Date>();
  for (const row of await db.select().from(stashdbReleases).where(fromFollowed(stashdbReleases))) {
    rows.set(row.sceneId, row);
    foundAt.set(row.sceneId, row.foundAt);
  }
  for (const row of await db.select().from(stashdbScenes).where(fromFollowed(stashdbScenes))) rows.set(row.sceneId, row);

  const scenes = [...rows.values()]
    .filter((row): row is typeof row & { date: string } => row.date !== null)
    .sort((a, b) => b.date.localeCompare(a.date) || a.sceneId.localeCompare(b.sceneId))
    .slice(0, CALENDAR_LIMIT);
  const owned = await ownershipCheck(scenes);
  return {
    following: true,
    scenes: scenes.map((row) => ({
      sceneId: row.sceneId,
      title: row.title,
      date: row.date,
      image: row.image,
      url: `https://stashdb.org/scenes/${row.sceneId}`,
      studio: row.studioName,
      performers: row.performerNames,
      owned: owned(row),
      foundAt: foundAt.get(row.sceneId)?.toISOString() ?? null,
      sources: [
        ...new Set([
          ...row.performerStashdbIds.flatMap((id) => performerNames.get(id) ?? []),
          ...(row.studioStashdbId && row.studioName && studioIds.includes(row.studioStashdbId) ? [row.studioName] : []),
        ]),
      ],
    })),
  };
}

export type SuggestedPerformer = {
  stashdbId: string;
  name: string;
  /** Scenes with someone you follow, at studios you collect. */
  scenes: number;
  /** Who of yours they appear with most, up to two. */
  with: string[];
  /** Their performer here, if they have one. */
  local: { id: number; hasImage: boolean } | null;
};

const SUGGESTION_LIMIT = 12;

/**
 * Who to follow next: the people who most often share a scene with someone
 * this profile follows, at a studio you collect, counted from the cached
 * catalogues. Only those StashDB lists as the app shows performers (see
 * isListedPerformer), and never someone already followed.
 */
export async function suggestedPerformers(profileId: number): Promise<SuggestedPerformer[]> {
  const followed = await followedPerformers(profileId);
  if (followed.length === 0) return [];
  const followedIds = new Set(followed.map((p) => p.stashdbId!));
  const followedNames = new Map(followed.map((p) => [p.stashdbId!, p.name]));

  const scenes = await db
    .select()
    .from(stashdbScenes)
    .where(sql`${stashdbScenes.performerStashdbIds} ?| ${anyOf([...followedIds])}`);
  const atCollectedStudio = await collectedStudios();

  const tally = new Map<string, { name: string; scenes: number; with: Map<string, number> }>();
  for (const scene of scenes) {
    if (!atCollectedStudio(scene)) continue;
    const yours = scene.cast.filter((member) => followedIds.has(member.id));
    for (const member of scene.cast) {
      if (followedIds.has(member.id) || !isListedPerformer(member.gender)) continue;
      const entry = tally.get(member.id) ?? { name: member.name, scenes: 0, with: new Map() };
      entry.scenes += 1;
      for (const mine of yours) {
        const name = followedNames.get(mine.id) ?? mine.name;
        entry.with.set(name, (entry.with.get(name) ?? 0) + 1);
      }
      tally.set(member.id, entry);
    }
  }

  // Twice at least: once is a coincidence of casting, not a pattern.
  const ranked = [...tally.entries()]
    .filter(([, entry]) => entry.scenes >= 2)
    .sort((a, b) => b[1].scenes - a[1].scenes || a[1].name.localeCompare(b[1].name));
  if (ranked.length === 0) return [];

  // Their performer here, by StashDB link or else by name; and someone this
  // profile follows under a name that isn't linked yet is no suggestion.
  const candidates = ranked.slice(0, SUGGESTION_LIMIT * 3);
  const locals = await db
    .select({
      id: performers.id,
      name: performers.name,
      stashdbId: performers.stashdbId,
      imageFile: performers.imageFile,
      followedAt: profilePerformerState.followedAt,
    })
    .from(performers)
    .leftJoin(
      profilePerformerState,
      and(eq(profilePerformerState.performerId, performers.id), eq(profilePerformerState.profileId, profileId)),
    )
    .where(
      sql`(${inArray(performers.stashdbId, candidates.map(([id]) => id))}
        or lower(${performers.name}) in (${sql.join(candidates.map(([, e]) => sql`${e.name.toLowerCase()}`), sql`, `)}))`,
    );
  const localFor = (stashdbId: string, name: string) =>
    locals.find((p) => p.stashdbId === stashdbId) ??
    locals.find((p) => p.stashdbId === null && p.name.toLowerCase() === name.toLowerCase());

  const suggestions: SuggestedPerformer[] = [];
  for (const [stashdbId, entry] of candidates) {
    const local = localFor(stashdbId, entry.name);
    if (local?.followedAt) continue;
    suggestions.push({
      stashdbId,
      name: local?.name ?? entry.name,
      scenes: entry.scenes,
      with: [...entry.with.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([name]) => name),
      local: local ? { id: local.id, hasImage: local.imageFile !== null } : null,
    });
    if (suggestions.length === SUGGESTION_LIMIT) break;
  }
  return suggestions;
}

/**
 * Follows someone from StashDB for this profile. Their performer here is
 * found by StashDB link, or by name (and then linked), or made: linked, with
 * StashDB's photo, and kept even with no videos yet. Their catalogue is
 * fetched in the background so they reach Wanted soon after.
 */
export async function followFromStashDb(profileId: number, apiKey: string, stashdbId: string): Promise<{ performerId: number }> {
  let [performer] = await db
    .select({ id: performers.id, imageFile: performers.imageFile })
    .from(performers)
    .where(eq(performers.stashdbId, stashdbId));

  if (!performer) {
    const source = await fetchStashDbPerformer(apiKey, stashdbId);
    const name = normalizeName(source.name);
    [performer] = await db
      .select({ id: performers.id, imageFile: performers.imageFile })
      .from(performers)
      .where(and(sql`lower(${performers.name}) = lower(${name})`, isNull(performers.stashdbId)));
    if (performer) {
      await db.update(performers).set({ stashdbId }).where(eq(performers.id, performer.id));
    } else {
      [performer] = await db
        .insert(performers)
        // The user's, not the scanner's: the purge of empty performers leaves it.
        .values({ name, origin: "user", stashdbId })
        .returning({ id: performers.id, imageFile: performers.imageFile });
    }
    if (!performer.imageFile && source.image) {
      try {
        const fileName = await savePerformerImage(await downloadStashDbImage(source.image), performer.id, "avatar");
        await db.update(performers).set({ imageFile: fileName }).where(eq(performers.id, performer.id));
      } catch {
        // A photo that won't download is no reason not to follow.
      }
    }
  }

  await setPerformerFollowed(profileId, performer.id, true);
  void refreshCatalogue(stashdbId).catch(() => {});
  return { performerId: performer.id };
}
