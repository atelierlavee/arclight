// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { and, desc, eq, inArray, isNotNull, lt, sql } from "drizzle-orm";
import { db } from "../db/client.js";
import {
  appSettings,
  mediaItems,
  performers,
  profilePerformerState,
  profileStudioState,
  stashdbReleases,
  stashdbScenes,
  studios,
} from "../db/schema.js";
import { ownershipCheck, refreshAllCatalogues } from "./missingScenes.js";
import { fetchRecentScenes, getStashDbKey, type StashDbRelease } from "../metadata/stashdb.js";

/**
 * New releases from who you follow, from StashDB.
 *
 * Once a day (and on "Check now") the latest scenes of every followed
 * performer and studio that is linked to StashDB are fetched and kept in
 * stashdb_releases. Only StashDB ids are sent, never anything about the
 * library. The feed then shows each profile the ones from who *it* follows,
 * minus scenes already in the library.
 */

const CHECKED_KEY = "stashdbReleasesCheckedAt";
/** A release older than this is no longer "new". */
const RECENT_DAYS = 90;
/** Kept a little longer than shown, so a day's gap doesn't re-add old ones. */
const KEEP_DAYS = 120;
/** A pause between requests, to be a polite client of someone else's server. */
const PAUSE_MS = 300;
/** A cap on the work behind one check. */
const MAX_FOLLOWS = 300;

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

let running: Promise<{ checked: number; found: number }> | null = null;

/** Runs one check; a second call while one is running waits for it instead. */
export function checkReleases(): Promise<{ checked: number; found: number }> {
  running ??= runCheck().finally(() => {
    running = null;
  });
  return running;
}

async function runCheck(): Promise<{ checked: number; found: number }> {
  const apiKey = getStashDbKey();
  if (!apiKey) return { checked: 0, found: 0 };

  // Followed by anyone: the rows are shared, and each profile sees its own.
  const followedPerformers = await db
    .selectDistinct({ stashdbId: performers.stashdbId })
    .from(profilePerformerState)
    .innerJoin(performers, eq(performers.id, profilePerformerState.performerId))
    .where(and(isNotNull(profilePerformerState.followedAt), isNotNull(performers.stashdbId)));
  const followedStudios = await db
    .selectDistinct({ stashdbId: studios.stashdbId })
    .from(profileStudioState)
    .innerJoin(studios, eq(studios.id, profileStudioState.studioId))
    .where(and(isNotNull(profileStudioState.followedAt), isNotNull(studios.stashdbId)));

  const targets = [
    ...followedPerformers.map((row) => ({ performer: row.stashdbId! })),
    ...followedStudios.map((row) => ({ studio: row.stashdbId! })),
  ].slice(0, MAX_FOLLOWS);

  const cutoff = daysAgo(RECENT_DAYS);
  const found = new Map<string, StashDbRelease>();
  for (const target of targets) {
    try {
      for (const scene of await fetchRecentScenes(apiKey, target)) {
        if (scene.date && scene.date >= cutoff) found.set(scene.id, scene);
      }
    } catch {
      // One performer failing (or StashDB having a moment) doesn't end the check.
    }
    if (PAUSE_MS > 0 && process.env.NODE_ENV !== "test") await new Promise((r) => setTimeout(r, PAUSE_MS));
  }

  for (const scene of found.values()) {
    const values = {
      title: scene.title,
      date: scene.date,
      image: scene.image,
      studioName: scene.studio?.name ?? null,
      studioStashdbId: scene.studio?.id ?? null,
      performerNames: scene.performerNames,
      performerStashdbIds: scene.performerIds,
      cast: scene.cast,
    };
    await db
      .insert(stashdbReleases)
      .values({ sceneId: scene.id, ...values })
      .onConflictDoUpdate({ target: stashdbReleases.sceneId, set: values });
    // Into the catalogues too, so a new scene reaches Wanted the day it is
    // found rather than at the performer's next weekly refresh.
    await db
      .insert(stashdbScenes)
      .values({ sceneId: scene.id, ...values })
      .onConflictDoUpdate({ target: stashdbScenes.sceneId, set: { ...values, fetchedAt: new Date() } });
  }
  await db.delete(stashdbReleases).where(lt(stashdbReleases.date, daysAgo(KEEP_DAYS)));
  await db
    .insert(appSettings)
    .values({ key: CHECKED_KEY, value: new Date().toISOString() })
    .onConflictDoUpdate({ target: appSettings.key, set: { value: new Date().toISOString(), updatedAt: new Date() } });
  return { checked: targets.length, found: found.size };
}

export async function lastChecked(): Promise<string | null> {
  const [row] = await db.select().from(appSettings).where(eq(appSettings.key, CHECKED_KEY));
  return typeof row?.value === "string" ? row.value : null;
}

/** One profile's new releases: from who it follows, not in the library. */
export async function releasesFor(profileId: number) {
  const followedPerformers = await db
    .select({ id: performers.id, name: performers.name, stashdbId: performers.stashdbId })
    .from(profilePerformerState)
    .innerJoin(performers, eq(performers.id, profilePerformerState.performerId))
    .where(and(eq(profilePerformerState.profileId, profileId), isNotNull(profilePerformerState.followedAt)));
  const followedStudios = await db
    .select({ id: studios.id, name: studios.name, stashdbId: studios.stashdbId })
    .from(profileStudioState)
    .innerJoin(studios, eq(studios.id, profileStudioState.studioId))
    .where(and(eq(profileStudioState.profileId, profileId), isNotNull(profileStudioState.followedAt)));

  const performerIds = followedPerformers.map((p) => p.stashdbId).filter((id): id is string => id !== null);
  const studioIds = followedStudios.map((s) => s.stashdbId).filter((id): id is string => id !== null);
  const unlinked = [
    ...followedPerformers.filter((p) => !p.stashdbId).map((p) => ({ kind: "performer" as const, id: p.id, name: p.name })),
    ...followedStudios.filter((s) => !s.stashdbId).map((s) => ({ kind: "studio" as const, id: s.id, name: s.name })),
  ];
  if (performerIds.length === 0 && studioIds.length === 0) return { releases: [], unlinked };

  const fromFollowed = sql.join(
    [
      ...(studioIds.length ? [inArray(stashdbReleases.studioStashdbId, studioIds)] : []),
      ...(performerIds.length
        ? [sql`${stashdbReleases.performerStashdbIds} ?| array[${sql.join(performerIds.map((id) => sql`${id}`), sql`, `)}]::text[]`]
        : []),
    ],
    sql` or `,
  );
  const rows = await db
    .select()
    .from(stashdbReleases)
    .where(
      and(
        sql`(${fromFollowed})`,
        sql`${stashdbReleases.date} >= ${daysAgo(RECENT_DAYS)}`,
        sql`not exists (select 1 from ${mediaItems} where ${mediaItems.stashdbSceneId} = ${stashdbReleases.sceneId})`,
      ),
    )
    .orderBy(desc(stashdbReleases.date))
    // Read past the 60 shown: some are dropped just below.
    .limit(120);

  // "Do you have it" decided the way Wanted and the Released calendar decide
  // it (synced, or a local video of someone in it with the same date or a
  // matching title), so this card never lists as missing a scene the
  // calendar on the next tab marks as yours.
  const owned = await ownershipCheck(rows);
  const missing = rows.filter((row) => !owned(row)).slice(0, 60);

  return {
    releases: missing.map((row) => ({
      sceneId: row.sceneId,
      title: row.title,
      date: row.date,
      image: row.image,
      url: `https://stashdb.org/scenes/${row.sceneId}`,
      studio: row.studioName,
      performers: row.performerNames,
    })),
    unlinked,
  };
}

let timer: ReturnType<typeof setInterval> | null = null;

/**
 * Once a day, starting a minute after boot: new releases, then any
 * performer catalogue older than a week (library/missingScenes.ts). Does
 * nothing without a StashDB key.
 */
export function startReleaseSchedule(): void {
  if (timer) return;
  const run = () => {
    if (!getStashDbKey()) return;
    // One after the other, so StashDB sees one polite client, not two.
    void checkReleases()
      .catch(() => {})
      .then(() => refreshAllCatalogues())
      .catch(() => {});
  };
  setTimeout(run, 60_000).unref?.();
  timer = setInterval(run, 24 * 60 * 60_000);
  timer.unref?.();
}
