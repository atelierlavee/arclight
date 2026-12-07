// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { and, eq, inArray, isNotNull, lt, sql } from "drizzle-orm";
import { db } from "../db/client.js";
import {
  mediaFiles,
  mediaItemPerformers,
  mediaItemTypes,
  mediaItems,
  performers,
  profilePerformerState,
  profileReleaseDismissals,
  stashdbCatalogueChecks,
  stashdbScenes,
  studios,
} from "../db/schema.js";
import { fetchPerformerCatalogue, getStashDbKey } from "../metadata/stashdb.js";

/**
 * What you don't have: the StashDB scenes of your performers that aren't in
 * the library.
 *
 * A linked performer's whole catalogue is fetched from StashDB (only their
 * StashDB id is sent) and kept in stashdb_scenes, refreshed weekly. Which of
 * those you already have is worked out when asked, and generously: most
 * videos were never synced to a StashDB scene, so a scene counts as yours if
 *
 *  - a video is synced to it, or
 *  - one of its performers' videos here has the same release date, or
 *  - one of their videos has the same title (or file name), loosely compared.
 *
 * The aim is suggestions of things you don't have, so a near miss is left out
 * rather than offered. And only from studios you collect (a studio with a
 * video here): a performer's whole catalogue runs to thousands, and the
 * scenes worth suggesting are the ones from places you already watch. The
 * Wanted page narrows further, to the performers this profile follows. Every video counts, vaulted ones too: the point is not
 * to suggest something already on disk.
 */

/** A catalogue older than this is fetched again. */
const STALE_DAYS = 7;
/** A cap on the performers behind one refresh. */
const MAX_PERFORMERS = 300;
const PAUSE_MS = process.env.NODE_ENV === "test" ? 0 : 300;
/** How many of each performer's missing scenes the library-wide list carries. */
const PER_PERFORMER = 30;
/** Shorter than this, a title is only compared whole: "Hot" is inside too much. */
const MIN_CONTAINED = 10;

export type MissingScene = {
  sceneId: string;
  title: string | null;
  date: string | null;
  image: string | null;
  url: string;
  studio: string | null;
  performers: string[];
};

const inFlight = new Map<string, Promise<void>>();

/**
 * Fetches one performer's catalogue unless it was fetched within the week
 * (or `force`). Two calls for the same performer share one fetch.
 */
export function refreshCatalogue(stashdbId: string, { force = false } = {}): Promise<void> {
  let running = inFlight.get(stashdbId);
  if (!running) {
    running = fetchAndStore(stashdbId, force).finally(() => inFlight.delete(stashdbId));
    inFlight.set(stashdbId, running);
  }
  return running;
}

async function fetchAndStore(stashdbId: string, force: boolean): Promise<void> {
  const apiKey = getStashDbKey();
  if (!apiKey) return;
  if (!force) {
    const [check] = await db
      .select()
      .from(stashdbCatalogueChecks)
      .where(eq(stashdbCatalogueChecks.performerStashdbId, stashdbId));
    if (check && check.checkedAt.getTime() > Date.now() - STALE_DAYS * 86_400_000) return;
  }

  const { total, scenes } = await fetchPerformerCatalogue(apiKey, stashdbId, PAUSE_MS);
  const now = new Date();
  for (const scene of scenes) {
    const values = {
      title: scene.title,
      date: scene.date,
      image: scene.image,
      studioName: scene.studio?.name ?? null,
      studioStashdbId: scene.studio?.id ?? null,
      performerNames: scene.performerNames,
      performerStashdbIds: scene.performerIds,
      cast: scene.cast,
      fetchedAt: now,
    };
    await db
      .insert(stashdbScenes)
      .values({ sceneId: scene.id, ...values })
      .onConflictDoUpdate({ target: stashdbScenes.sceneId, set: values });
  }
  // A scene StashDB no longer lists for them (removed, or credited to
  // someone else) goes. One shared with another performer comes back with
  // their next refresh if it is still theirs.
  await db
    .delete(stashdbScenes)
    .where(
      and(
        sql`${stashdbScenes.performerStashdbIds} ? ${stashdbId}`,
        lt(stashdbScenes.fetchedAt, now),
      ),
    );
  await db
    .insert(stashdbCatalogueChecks)
    .values({ performerStashdbId: stashdbId, checkedAt: now, total })
    .onConflictDoUpdate({ target: stashdbCatalogueChecks.performerStashdbId, set: { checkedAt: now, total } });
}

/** Linked performers with at least one video here: whose catalogues are worth keeping. */
async function collectedPerformers() {
  return db
    .selectDistinct({ id: performers.id, name: performers.name, stashdbId: performers.stashdbId })
    .from(performers)
    .innerJoin(mediaItemPerformers, eq(mediaItemPerformers.performerId, performers.id))
    .innerJoin(mediaItems, eq(mediaItems.id, mediaItemPerformers.mediaItemId))
    .innerJoin(mediaItemTypes, and(eq(mediaItemTypes.id, mediaItems.itemTypeId), eq(mediaItemTypes.name, "video")))
    .where(isNotNull(performers.stashdbId));
}

/** Linked performers anyone follows (or this profile follows), whether or not they have a video here yet. */
export async function followedPerformers(profileId?: number) {
  return db
    .selectDistinct({ id: performers.id, name: performers.name, stashdbId: performers.stashdbId })
    .from(profilePerformerState)
    .innerJoin(performers, eq(performers.id, profilePerformerState.performerId))
    .where(
      and(
        isNotNull(profilePerformerState.followedAt),
        isNotNull(performers.stashdbId),
        profileId === undefined ? undefined : eq(profilePerformerState.profileId, profileId),
      ),
    );
}

let refreshing: Promise<{ checked: number }> | null = null;

/** Refreshes every collected performer's catalogue; stale ones only unless `force`. */
export function refreshAllCatalogues({ force = false } = {}): Promise<{ checked: number }> {
  refreshing ??= (async () => {
    if (!getStashDbKey()) return { checked: 0 };
    const ids = new Set([...(await followedPerformers()), ...(await collectedPerformers())].map((p) => p.stashdbId!));
    const targets = [...ids].slice(0, MAX_PERFORMERS);
    for (const performer of targets) {
      try {
        await refreshCatalogue(performer, { force });
      } catch {
        // One performer failing (or StashDB having a moment) doesn't end the run.
      }
    }
    return { checked: targets.length };
  })().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

/** Lowercase letters and digits only, accents dropped, words single-spaced. */
export function normaliseTitle(title: string): string {
  return title
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\.[a-z0-9]{2,4}$/, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Whether a local title (or file name) is plausibly this StashDB title. */
export function titlesMatch(local: string, remote: string): boolean {
  if (!local || !remote) return false;
  if (local === remote) return true;
  const [shorter, longer] = local.length <= remote.length ? [local, remote] : [remote, local];
  return shorter.length >= MIN_CONTAINED && ` ${longer} `.includes(` ${shorter} `);
}

type LocalVideo = { date: string | null; titles: string[] };

/** The videos here of each of these performers (by StashDB id), as dates and titles to compare. */
async function localVideosOf(stashdbIds: string[]): Promise<Map<string, LocalVideo[]>> {
  const byPerformer = new Map<string, LocalVideo[]>();
  if (stashdbIds.length === 0) return byPerformer;
  const rows = await db
    .select({
      stashdbId: performers.stashdbId,
      itemId: mediaItems.id,
      title: mediaItems.title,
      date: mediaItems.releaseDate,
      path: mediaFiles.path,
    })
    .from(performers)
    .innerJoin(mediaItemPerformers, eq(mediaItemPerformers.performerId, performers.id))
    .innerJoin(mediaItems, eq(mediaItems.id, mediaItemPerformers.mediaItemId))
    // Videos only: a photo set from the same day is not the scene.
    .innerJoin(mediaItemTypes, and(eq(mediaItemTypes.id, mediaItems.itemTypeId), eq(mediaItemTypes.name, "video")))
    .leftJoin(mediaFiles, eq(mediaFiles.mediaItemId, mediaItems.id))
    .where(inArray(performers.stashdbId, stashdbIds));

  const items = new Map<number, { stashdbId: string; video: LocalVideo }>();
  for (const row of rows) {
    let entry = items.get(row.itemId);
    if (!entry) {
      entry = { stashdbId: row.stashdbId!, video: { date: row.date, titles: [normaliseTitle(row.title)] } };
      items.set(row.itemId, entry);
      const list = byPerformer.get(entry.stashdbId) ?? [];
      list.push(entry.video);
      byPerformer.set(entry.stashdbId, list);
    }
    if (row.path) entry.video.titles.push(normaliseTitle(row.path.split(/[\\/]/).pop() ?? ""));
  }
  return byPerformer;
}

/** Studios with a video here, by StashDB id where linked and by name either way. */
export async function collectedStudios(): Promise<(scene: SceneRow) => boolean> {
  const rows = await db
    .selectDistinct({ name: studios.name, stashdbId: studios.stashdbId })
    .from(studios)
    .innerJoin(mediaItems, eq(mediaItems.studioId, studios.id))
    .innerJoin(mediaItemTypes, and(eq(mediaItemTypes.id, mediaItems.itemTypeId), eq(mediaItemTypes.name, "video")));
  const ids = new Set(rows.map((row) => row.stashdbId).filter((id): id is string => id !== null));
  const names = new Set(rows.map((row) => normaliseTitle(row.name)));
  return (scene) =>
    (scene.studioStashdbId !== null && ids.has(scene.studioStashdbId)) ||
    (scene.studioName !== null && names.has(normaliseTitle(scene.studioName)));
}

/** The fields of a cached StashDB scene that matching looks at. */
type SceneRow = Pick<
  typeof stashdbScenes.$inferSelect,
  "sceneId" | "title" | "date" | "studioName" | "studioStashdbId" | "performerStashdbIds"
>;

/**
 * A check of whether you have each of these scenes, loaded once for all of
 * them: synced videos, and the local videos of everyone in them.
 */
export async function ownershipCheck(scenes: SceneRow[]): Promise<(scene: SceneRow) => boolean> {
  const synced = new Set(
    (
      await db
        .select({ id: mediaItems.stashdbSceneId })
        .from(mediaItems)
        .where(isNotNull(mediaItems.stashdbSceneId))
    ).map((row) => row.id!),
  );
  // Every performer of the scene who is here: a scene you have filed under
  // her co-star is still a scene you have.
  const local = await localVideosOf([...new Set(scenes.flatMap((s) => s.performerStashdbIds))]);
  return (scene) => isOwned(scene, synced, local);
}

function isOwned(scene: SceneRow, synced: Set<string>, local: Map<string, LocalVideo[]>): boolean {
  if (synced.has(scene.sceneId)) return true;
  const title = scene.title ? normaliseTitle(scene.title) : "";
  for (const performerId of scene.performerStashdbIds) {
    for (const video of local.get(performerId) ?? []) {
      if (scene.date && video.date === scene.date) return true;
      if (title && video.titles.some((t) => titlesMatch(t, title))) return true;
    }
  }
  return false;
}

/** The missing scenes of these performers at studios you collect, for one profile, newest first, per performer. */
async function missingByPerformer(
  profileId: number,
  stashdbIds: string[],
  {
    allStudios = false,
    owned: ownedCounts,
  }: {
    allStudios?: boolean;
    /** Filled, when given, with how many of each one's scenes there you have. */
    owned?: Map<string, number>;
  } = {},
): Promise<Map<string, MissingScene[]>> {
  const result = new Map<string, MissingScene[]>(stashdbIds.map((id) => [id, []]));
  if (stashdbIds.length === 0) return result;

  const scenes = await db
    .select()
    .from(stashdbScenes)
    .where(
      and(
        sql`${stashdbScenes.performerStashdbIds} ?| array[${sql.join(stashdbIds.map((id) => sql`${id}`), sql`, `)}]::text[]`,
        sql`not exists (select 1 from ${profileReleaseDismissals} d where d.profile_id = ${profileId} and d.scene_id = ${stashdbScenes.sceneId})`,
      ),
    )
    .orderBy(sql`${stashdbScenes.date} desc nulls last`, stashdbScenes.sceneId);

  const owned = await ownershipCheck(scenes);
  const atCollectedStudio = allStudios ? () => true : await collectedStudios();

  for (const scene of scenes) {
    if (!atCollectedStudio(scene)) continue;
    if (owned(scene)) {
      if (ownedCounts) {
        for (const id of scene.performerStashdbIds) {
          if (result.has(id)) ownedCounts.set(id, (ownedCounts.get(id) ?? 0) + 1);
        }
      }
      continue;
    }
    const entry: MissingScene = {
      sceneId: scene.sceneId,
      title: scene.title,
      date: scene.date,
      image: scene.image,
      url: `https://stashdb.org/scenes/${scene.sceneId}`,
      studio: scene.studioName,
      performers: scene.performerNames,
    };
    for (const id of scene.performerStashdbIds) result.get(id)?.push(entry);
  }
  return result;
}

/**
 * One performer's missing scenes. Their catalogue is fetched first if it
 * never has been, so the section has something to show on a first visit.
 * Only at studios with a video here, unless `allStudios`.
 */
export async function missingForPerformer(
  profileId: number,
  performerId: number,
  { allStudios = false }: { allStudios?: boolean } = {},
) {
  const [performer] = await db
    .select({ stashdbId: performers.stashdbId })
    .from(performers)
    .where(eq(performers.id, performerId));
  if (!performer?.stashdbId) return { linked: false, checkedAt: null, total: 0, owned: 0, missing: [] as MissingScene[] };

  let [check] = await db
    .select()
    .from(stashdbCatalogueChecks)
    .where(eq(stashdbCatalogueChecks.performerStashdbId, performer.stashdbId));
  if (!check && getStashDbKey()) {
    await refreshCatalogue(performer.stashdbId);
    [check] = await db
      .select()
      .from(stashdbCatalogueChecks)
      .where(eq(stashdbCatalogueChecks.performerStashdbId, performer.stashdbId));
  }

  const ownedCounts = new Map<string, number>();
  const missing =
    (await missingByPerformer(profileId, [performer.stashdbId], { allStudios, owned: ownedCounts })).get(
      performer.stashdbId,
    ) ?? [];
  return {
    linked: true,
    checkedAt: check?.checkedAt.toISOString() ?? null,
    total: check?.total ?? 0,
    owned: ownedCounts.get(performer.stashdbId) ?? 0,
    missing,
  };
}

/**
 * Every performer this profile follows with something missing, the most
 * missing first, and how many of theirs you already have (the hunt's
 * progress). Those with nothing missing but something owned are `complete`.
 * From the cache only.
 */
export async function missingForLibrary(profileId: number) {
  const collected = await followedPerformers(profileId);
  const ownedCounts = new Map<string, number>();
  const byId = await missingByPerformer(
    profileId,
    collected.map((p) => p.stashdbId!),
    { owned: ownedCounts },
  );
  const [latest] = await db
    .select({ at: sql<Date | null>`max(${stashdbCatalogueChecks.checkedAt})` })
    .from(stashdbCatalogueChecks);
  const checkedAt = latest?.at ? new Date(latest.at).toISOString() : null;

  const groups = collected
    .map((p) => {
      const missing = byId.get(p.stashdbId!) ?? [];
      // The newest few each: a catalogue can run to hundreds, and the
      // performer's own page has the rest.
      return {
        performer: { id: p.id, name: p.name },
        count: missing.length,
        owned: ownedCounts.get(p.stashdbId!) ?? 0,
        missing: missing.slice(0, PER_PERFORMER),
      };
    });
  const complete = groups
    .filter((group) => group.count === 0 && group.owned > 0)
    .map(({ performer, owned }) => ({ performer, owned }))
    .sort((a, b) => a.performer.name.localeCompare(b.performer.name));
  const wanted = groups
    .filter((group) => group.count > 0)
    .sort((a, b) => b.count - a.count || a.performer.name.localeCompare(b.performer.name));
  // A scene with two of your performers is under each; counted once here.
  const total = new Set([...byId.values()].flatMap((scenes) => scenes.map((scene) => scene.sceneId))).size;
  return { checkedAt, total, performers: wanted, complete };
}

/** A scene released within this many days is "new" for the bell. */
const ALERT_DAYS = 14;

/**
 * For the notification bell: how many of this profile's Wanted scenes came
 * out in the last two weeks, and the newest one's date. The date changes
 * when another arrives, which is what brings a dismissed notice back.
 */
export async function wantedSummary(profileId: number): Promise<{ count: number; newest: string | null }> {
  const followed = await followedPerformers(profileId);
  const byId = await missingByPerformer(
    profileId,
    followed.map((p) => p.stashdbId!),
  );
  const today = new Date().toISOString().slice(0, 10);
  const since = new Date(Date.now() - ALERT_DAYS * 86_400_000).toISOString().slice(0, 10);
  const recent = new Map<string, string>();
  for (const scenes of byId.values()) {
    for (const scene of scenes) {
      if (scene.date && scene.date >= since && scene.date <= today) recent.set(scene.sceneId, scene.date);
    }
  }
  const dates = [...recent.values()].sort();
  return { count: recent.size, newest: dates.at(-1) ?? null };
}
