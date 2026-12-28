// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { db } from "../db/client.js";
import { profileTaste, tasteMoodPeriods, tasteMoods } from "../db/schema.js";
import { notDecoy } from "./visibility.js";
import {
  MIN_LIKED,
  meaningScores,
  peopleScores,
  percentiles,
  readSignals,
  resetAt,
  topAffinities,
  weightsOf,
  type Affinity,
  type TasteModel,
} from "./taste.js";

/**
 * Moods for the taste engine (library/taste.ts).
 *
 * The engine learns one picture of what a profile likes, but what you want
 * varies by night. A mood is a name, a few tags and an optional length
 * limit; while one is on, `pickCandidates` keeps only the videos that fit it
 * and ranks them by your taste and the mood together. Made for tonight,
 * Surprise me, Channels' For you and Ask all pick through there, so they
 * follow without knowing about moods.
 *
 * A mood lasts until the time the client sends (the next 6 am, its time),
 * and is stored on the server so every device agrees. Each mood also learns
 * on its own: what you did while it was on (its periods) counts towards it,
 * using the engine's own signals, weights and parts, cut to those times.
 *
 * The decoy profile never has moods: nothing is seeded, stored or applied
 * for it.
 */

export type Mood = { id: number; name: string; tagIds: number[]; maxMinutes: number | null; position: number };
export type ActiveMood = Mood & { until: Date };

/** The longest a mood may be set for, so a bad clock can't leave one on for good. */
export const MAX_MOOD_HOURS = 36;
/** Only the best this share of videos by mood fit count as fitting it. */
const FIT_SHARE = 0.4;
/** Your overall taste and the mood's fit, blended for the ranking. */
const TASTE_WEIGHT = 0.35;
const FIT_WEIGHT = 0.65;
/** How the mood's parts are blended, as percentiles, like the engine's own. */
const FIT_PARTS = { tags: 0.5, people: 0.3, meaning: 0.2 } as const;

/**
 * The six moods each profile starts with. Their tags are StashDB names,
 * matched to the library's tags ignoring case; one the library doesn't
 * have is left out, so several spellings are listed.
 */
export const STARTER_MOODS: { name: string; tags: string[]; maxMinutes?: number }[] = [
  { name: "Slow & sensual", tags: ["Romantic", "Sensual", "Passionate", "Massage", "Erotic", "Kissing"] },
  { name: "Rough", tags: ["Rough Sex", "Rough", "Choking", "Spanking", "Hair Pulling", "Slapping", "Face Slapping"] },
  { name: "Solo", tags: ["Solo", "Solo Female", "Solo Male", "Masturbation", "Solo Masturbation"] },
  { name: "Girls only", tags: ["Lesbian", "Lesbian Sex", "Girl on Girl", "All Girl"] },
  { name: "Group", tags: ["Group Sex", "Threesome", "Foursome", "Orgy", "Gangbang", "Gang Bang"] },
  { name: "Quickie", tags: ["Quickie"], maxMinutes: 20 },
];

async function isDecoy(profile: number): Promise<boolean> {
  const { rows } = await db.execute<{ real: boolean }>(sql`select ${notDecoy(profile)} as real`);
  return rows[0]?.real === false;
}

/**
 * Makes the starter moods the first time a profile asks for its moods. Only
 * once: a profile that deletes them all keeps none. The flag is claimed in
 * one statement, so two pages asking at once don't both seed.
 */
export async function ensureMoods(profile: number): Promise<void> {
  if (await isDecoy(profile)) return;
  const claimed = await db.execute<{ profile_id: number }>(sql`
    insert into profile_taste (profile_id, moods_seeded) values (${profile}, true)
    on conflict (profile_id) do update set moods_seeded = true where profile_taste.moods_seeded = false
    returning profile_id`);
  if (claimed.rows.length === 0) return;
  const wanted = [...new Set(STARTER_MOODS.flatMap((m) => m.tags.map((t) => t.toLowerCase())))];
  const { rows } = await db.execute<{ id: number; name: string }>(
    sql`select id, lower(name) as name from tags where lower(name) in ${wanted}`,
  );
  const tagId = new Map(rows.map((r) => [r.name, r.id]));
  await db.insert(tasteMoods).values(
    STARTER_MOODS.map((m, position) => ({
      profileId: profile,
      name: m.name,
      tagIds: [...new Set(m.tags.map((t) => tagId.get(t.toLowerCase())).filter((id): id is number => id !== undefined))],
      maxMinutes: m.maxMinutes ?? null,
      position,
    })),
  );
}

export async function listMoods(profile: number): Promise<Mood[]> {
  return db
    .select({
      id: tasteMoods.id,
      name: tasteMoods.name,
      tagIds: tasteMoods.tagIds,
      maxMinutes: tasteMoods.maxMinutes,
      position: tasteMoods.position,
    })
    .from(tasteMoods)
    .where(eq(tasteMoods.profileId, profile))
    .orderBy(asc(tasteMoods.position), asc(tasteMoods.id));
}

/**
 * Tonight's mood, or null for Any mood. One past its time is put away here:
 * cleared, and its period closed at the time it ran out rather than now, so
 * the morning after doesn't count towards it.
 */
export async function activeMood(profile: number): Promise<ActiveMood | null> {
  const { rows } = await db.execute<{
    id: number;
    name: string;
    tag_ids: number[];
    max_minutes: number | null;
    position: number;
    until: Date | string;
  }>(sql`
    select m.id, m.name, m.tag_ids, m.max_minutes, m.position, pt.mood_until as until
    from profile_taste pt
    join taste_moods m on m.id = pt.mood_id
    where pt.profile_id = ${profile} and pt.mood_until is not null and ${notDecoy(profile)}`);
  const row = rows[0];
  if (!row) return null;
  const until = new Date(row.until);
  if (until.getTime() <= Date.now()) {
    await db.transaction(async (tx) => {
      await tx
        .update(tasteMoodPeriods)
        .set({ endedAt: until })
        .where(and(eq(tasteMoodPeriods.profileId, profile), isNull(tasteMoodPeriods.endedAt)));
      await tx.update(profileTaste).set({ moodId: null, moodUntil: null }).where(eq(profileTaste.profileId, profile));
    });
    return null;
  }
  return { id: row.id, name: row.name, tagIds: row.tag_ids ?? [], maxMinutes: row.max_minutes, position: row.position, until };
}

/**
 * Chooses tonight's mood (null: Any mood) until `until`. The old mood's
 * period closes and the new one's opens; choosing the mood that is already
 * on only moves its end, so its period carries on unbroken.
 */
export async function setMood(profile: number, moodId: number | null, until: Date): Promise<ActiveMood | null> {
  // Nothing is stored for the decoy: Any mood is all it ever has.
  if (await isDecoy(profile)) return null;
  const current = await activeMood(profile);
  if (moodId !== null && current?.id === moodId) {
    await db.update(profileTaste).set({ moodUntil: until }).where(eq(profileTaste.profileId, profile));
    return { ...current, until };
  }
  await db.transaction(async (tx) => {
    await tx
      .update(tasteMoodPeriods)
      .set({ endedAt: new Date() })
      .where(and(eq(tasteMoodPeriods.profileId, profile), isNull(tasteMoodPeriods.endedAt)));
    const set = { moodId, moodUntil: moodId === null ? null : until };
    await tx
      .insert(profileTaste)
      .values({ profileId: profile, ...set })
      .onConflictDoUpdate({ target: profileTaste.profileId, set });
    if (moodId !== null) await tx.insert(tasteMoodPeriods).values({ profileId: profile, moodId });
  });
  return activeMood(profile);
}

/** How well each video fits a mood, and what the mood has learned. */
export type MoodFit = {
  /** Videos that fit: the best by fit, and within the length limit. */
  fits: Set<number>;
  /** Turned down while this mood was on: out of this mood only. */
  dismissed: Set<number>;
  /** A video's place in the mood: your taste and its fit together. */
  blend: (id: number, score: number) => number;
  /** Whether it has enough in-mood likes of its own to learn from. */
  learned: boolean;
  muses: Affinity[];
  tags: Affinity[];
};

const cache = new Map<string, { base: TasteModel; signature: string; fit: MoodFit }>();

/**
 * Everything a mood's fit reads beyond the base model: its definition, its
 * periods and its own "Not for me"s. The base model is new whenever the
 * signals change, so it is compared by identity.
 */
async function moodSignature(profile: number, mood: Mood): Promise<string> {
  const { rows } = await db.execute<{ s: string }>(sql`
    select concat_ws(':',
      (select count(*) || '/' || coalesce(max(extract(epoch from started_at)), 0) || '/' || coalesce(max(extract(epoch from ended_at)), 0)
        || '/' || count(*) filter (where ended_at is null)
        from taste_mood_periods where profile_id = ${profile} and mood_id = ${mood.id}),
      (select count(*) || '/' || coalesce(max(extract(epoch from created_at)), 0)
        from profile_taste_dismissals where profile_id = ${profile} and mood_id = ${mood.id})
    ) as s`);
  return `${mood.tagIds.join(",")}|${mood.maxMinutes ?? ""}|${rows[0]?.s ?? ""}`;
}

/**
 * How well every visible video fits a mood, built from the base model's
 * library and the engine's own helpers:
 *
 *   tags     how many of the mood's tags it has, rarer tags counting more
 *   people   muses, studio and tags of what you liked in this mood
 *   meaning  its text vector against the centre of those likes
 *
 * The last two only once the mood has a few likes of its own. Each part is
 * a percentile, blended like the engine's parts, and only the best share by
 * fit (and, for a mood with a length limit, only videos within it) fits.
 */
export async function moodModel(profile: number, mood: Mood, base: TasteModel): Promise<MoodFit> {
  const key = `${profile}:${mood.id}`;
  const signature = await moodSignature(profile, mood);
  const held = cache.get(key);
  if (held && held.base === base && held.signature === signature) return held.fit;
  const fit = await buildFit(profile, mood, base);
  cache.set(key, { base, signature, fit });
  return fit;
}

async function buildFit(profile: number, mood: Mood, base: TasteModel): Promise<MoodFit> {
  const signals = await readSignals(profile, await resetAt(profile), mood.id);
  const weights = weightsOf(signals);
  const dismissed = new Set([...signals].filter(([, s]) => s.dismissed).map(([id]) => id));
  const learned = [...weights.values()].filter((w) => w > 0.25).length >= MIN_LIKED;
  const library = base.library;
  const nothing: MoodFit = { fits: new Set(), dismissed, blend: (_id, score) => score, learned, muses: [], tags: [] };
  if (!library) return nothing;

  // Only videos within the length limit are in the running at all, so a
  // Quickie is the best of the short ones rather than whatever short ones
  // survive a cut made across everything.
  const limit = mood.maxMinutes !== null ? mood.maxMinutes * 60 : null;
  const pool = [...library.visible].filter((id) => {
    if (limit === null) return true;
    const duration = library.durationOf.get(id);
    return duration !== null && duration !== undefined && duration <= limit;
  });

  const moodTags = new Set(mood.tagIds);
  const tagRaw = new Map<number, number>();
  for (const id of pool) {
    let sum = 0;
    for (const t of library.tagsOf.get(id) ?? []) if (moodTags.has(t.id)) sum += library.rarity(t.id);
    tagRaw.set(id, sum);
  }
  const hasTags = [...tagRaw.values()].some((v) => v > 0);

  const parts: { weight: number; pct: Map<number, number> }[] = [];
  if (hasTags) parts.push({ weight: FIT_PARTS.tags, pct: percentiles(tagRaw) });
  let muses: Affinity[] = [];
  let tags: Affinity[] = [];
  if (learned) {
    const people = peopleScores(library, weights);
    const inPool = (raw: Map<number, number>) => new Map(pool.flatMap((id) => (raw.has(id) ? [[id, raw.get(id)!] as const] : [])));
    parts.push({ weight: FIT_PARTS.people, pct: percentiles(inPool(people.raw)) });
    const meaning = await meaningScores(weights, library.visible);
    if (meaning.raw.size > 0) parts.push({ weight: FIT_PARTS.meaning, pct: percentiles(inPool(meaning.raw)) });
    muses = topAffinities(people.muses, 5);
    tags = topAffinities(people.tags, 6);
  }

  // With nothing to judge by (no tags in the library, nothing learned yet),
  // a length limit is the whole mood; without one, nothing fits.
  if (parts.length === 0) {
    if (limit === null) return { ...nothing, muses, tags };
    const flat = new Map(pool.map((id) => [id, 0.5]));
    return { fits: new Set(pool), dismissed, blend: blendWith(flat), learned, muses, tags };
  }

  const fitRaw = new Map<number, number>();
  for (const id of pool) {
    let sum = 0;
    let weight = 0;
    for (const part of parts) {
      const value = part.pct.get(id);
      if (value === undefined) continue;
      sum += part.weight * value;
      weight += part.weight;
    }
    fitRaw.set(id, weight > 0 ? sum / weight : 0);
  }
  const fitPct = percentiles(fitRaw);
  const fits = new Set(
    pool.filter((id) => (fitPct.get(id) ?? 0) >= 1 - FIT_SHARE && ((tagRaw.get(id) ?? 0) > 0 || learned)),
  );
  return { fits, dismissed, blend: blendWith(fitPct), learned, muses, tags };
}

function blendWith(fitPct: Map<number, number>): MoodFit["blend"] {
  return (id, score) => TASTE_WEIGHT * score + FIT_WEIGHT * (fitPct.get(id) ?? 0);
}

/** Forgets every cached mood fit (tests). */
export function forgetMoods(): void {
  cache.clear();
}
