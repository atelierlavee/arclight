// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { and, eq, gte, isNotNull, isNull, sql } from "drizzle-orm";
import { db } from "../db/client.js";
import {
  albums,
  mediaItemTypes,
  mediaItems,
  performers,
  profilePerformerState,
  stashdbCatalogueChecks,
  stashdbScenes,
} from "../db/schema.js";
import { visibleItems } from "./visibility.js";

/**
 * Moments: the Feed's posts that aren't a video — a followed performer's
 * birthday, the anniversary of their first scene, a round number of scenes
 * just passed, a new photo set, and the week's muse (added by the route).
 *
 * Each claims only what the data supports:
 *
 * - Birthdays come from the birthdate on the performer (synced from StashDB or
 *   typed in). A 29 February birthday is marked on the 28th in other years.
 * - First-scene anniversaries and scene milestones come from the performer's
 *   StashDB catalogue (library/missingScenes.ts), and only when it is
 *   complete — as many scenes stored as StashDB says they have — so "their
 *   first scene" really is the first. The performer's own career_start is a
 *   bare year, too coarse for an anniversary, so it isn't used.
 * - Milestones count dated scenes only. Undated ones would only push the real
 *   total higher, so "passed 100" stays true.
 */

export type PerformerRef = { id: number; name: string; hasImage: boolean };

export type Moment =
  | { kind: "muse"; key: string; at: string; performer: PerformerRef; line: string }
  | { kind: "birthday"; key: string; at: string; performer: PerformerRef; age: number | null }
  | { kind: "debut"; key: string; at: string; performer: PerformerRef; years: number; firstScene: string | null }
  | { kind: "milestone"; key: string; at: string; performer: PerformerRef; scenes: number }
  | {
      kind: "album";
      key: string;
      at: string;
      albumId: number;
      title: string;
      coverItemId: number | null;
      photoCount: number;
      video: { id: number; title: string } | null;
    };

/** Round numbers worth a post. */
export const MILESTONES = [25, 50, 100, 150, 200, 250, 300, 400, 500, 750, 1000];
/** How long after it happened a milestone or a new album stays in the Feed. */
export const RECENT_DAYS = 14;
const ALBUM_DAYS = 7;

/** YYYY-MM-DD → [year, month, day]. */
function parts(iso: string): [number, number, number] {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return [y, m, d];
}

function isLeap(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/** Whether an anniversary of `date` falls on `today` (both YYYY-MM-DD). */
export function anniversaryOn(date: string, today: string): boolean {
  const [, m, d] = parts(date);
  const [ty, tm, td] = parts(today);
  if (m === tm && d === td) return true;
  // A 29 February date is remembered on the 28th when there is no 29th.
  return m === 2 && d === 29 && tm === 2 && td === 28 && !isLeap(ty);
}

/** Whole years from `date` to `today`. */
export function yearsBetween(date: string, today: string): number {
  const [y, m, d] = parts(date);
  const [ty, tm, td] = parts(today);
  return ty - y - (tm < m || (tm === m && td < d) ? 1 : 0);
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** The highest milestone whose scene came out within RECENT_DAYS of `today`, and when. */
export function recentMilestone(datesAsc: string[], today: string): { scenes: number; date: string } | null {
  let found: { scenes: number; date: string } | null = null;
  for (const scenes of MILESTONES) {
    const date = datesAsc[scenes - 1];
    if (!date) break;
    const age = daysBetween(date, today);
    if (age >= 0 && age <= RECENT_DAYS) found = { scenes, date };
  }
  return found;
}

async function followedPerformers(profileId: number) {
  return db
    .select({
      id: performers.id,
      name: performers.name,
      hasImage: sql<boolean>`(${performers.imageFile} is not null)`,
      birthdate: performers.birthdate,
      stashdbId: performers.stashdbId,
    })
    .from(profilePerformerState)
    .innerJoin(performers, eq(performers.id, profilePerformerState.performerId))
    .where(
      and(
        eq(profilePerformerState.profileId, profileId),
        isNotNull(profilePerformerState.followedAt),
        isNull(performers.archivedAt),
      ),
    );
}

/** Birthdays, first-scene anniversaries and milestones of who this profile follows. */
export async function performerMoments(profileId: number, today: string): Promise<Moment[]> {
  const followed = await followedPerformers(profileId);
  const moments: Moment[] = [];
  const ref = (p: (typeof followed)[number]): PerformerRef => ({ id: p.id, name: p.name, hasImage: p.hasImage });

  for (const performer of followed) {
    if (performer.birthdate && anniversaryOn(performer.birthdate, today)) {
      const age = yearsBetween(performer.birthdate, today);
      moments.push({
        kind: "birthday",
        key: `birthday:${performer.id}:${today}`,
        at: today,
        performer: ref(performer),
        // An implausible age means a placeholder date: say nothing about it.
        age: age >= 18 && age < 100 ? age : null,
      });
    }
  }

  const linked = followed.filter((p) => p.stashdbId);
  for (const performer of linked) {
    const stashdbId = performer.stashdbId!;
    const [check] = await db
      .select({ total: stashdbCatalogueChecks.total })
      .from(stashdbCatalogueChecks)
      .where(eq(stashdbCatalogueChecks.performerStashdbId, stashdbId));
    if (!check || check.total <= 0) continue;
    const dated = await db
      .select({ date: stashdbScenes.date })
      .from(stashdbScenes)
      .where(and(sql`${stashdbScenes.performerStashdbIds} ? ${stashdbId}`, isNotNull(stashdbScenes.date)))
      .orderBy(stashdbScenes.date);
    const [{ stored } = { stored: 0 }] = await db
      .select({ stored: sql<number>`count(*)::int` })
      .from(stashdbScenes)
      .where(sql`${stashdbScenes.performerStashdbIds} ? ${stashdbId}`);
    // Only a whole catalogue can say which scene was first.
    if (stored < check.total) continue;
    const dates = dated.map((row) => row.date!).filter((date) => date <= today);
    if (dates.length === 0) continue;

    const first = dates[0];
    const years = yearsBetween(first, today);
    if (years >= 1 && anniversaryOn(first, today)) {
      const [scene] = await db
        .select({ title: stashdbScenes.title })
        .from(stashdbScenes)
        .where(and(sql`${stashdbScenes.performerStashdbIds} ? ${stashdbId}`, eq(stashdbScenes.date, first)))
        .limit(1);
      moments.push({
        kind: "debut",
        key: `debut:${performer.id}:${today}`,
        at: today,
        performer: ref(performer),
        years,
        firstScene: scene?.title ?? null,
      });
    }

    const milestone = recentMilestone(dates, today);
    if (milestone) {
      moments.push({
        kind: "milestone",
        key: `milestone:${performer.id}:${milestone.scenes}`,
        at: milestone.date,
        performer: ref(performer),
        scenes: milestone.scenes,
      });
    }
  }
  return moments;
}

/**
 * Photo sets that arrived in the last week with a video this profile can
 * see. An album without a visible video is left out: its photos would point
 * at a scene the library does not show.
 */
export async function albumMoments(profileId: number, now = new Date()): Promise<Moment[]> {
  const since = new Date(now.getTime() - ALBUM_DAYS * 86_400_000);
  const rows = await db
    .select({
      id: albums.id,
      title: albums.title,
      coverItemId: albums.coverItemId,
      createdAt: albums.createdAt,
    })
    .from(albums)
    .where(gte(albums.createdAt, since))
    .orderBy(sql`${albums.createdAt} desc`)
    .limit(10);

  const moments: Moment[] = [];
  for (const album of rows) {
    const [video] = await db
      .select({ id: mediaItems.id, title: mediaItems.title })
      .from(mediaItems)
      .innerJoin(mediaItemTypes, and(eq(mediaItemTypes.id, mediaItems.itemTypeId), eq(mediaItemTypes.name, "video")))
      .where(and(eq(mediaItems.albumId, album.id), visibleItems(profileId)))
      .limit(1);
    if (!video) continue;
    const photos = await db
      .select({ id: mediaItems.id })
      .from(mediaItems)
      .innerJoin(mediaItemTypes, and(eq(mediaItemTypes.id, mediaItems.itemTypeId), eq(mediaItemTypes.name, "photo")))
      .where(and(eq(mediaItems.albumId, album.id), visibleItems(profileId)))
      .orderBy(mediaItems.id);
    if (photos.length === 0) continue;
    const cover = photos.some((p) => p.id === album.coverItemId) ? album.coverItemId : photos[0].id;
    moments.push({
      kind: "album",
      key: `album:${album.id}`,
      at: album.createdAt.toISOString(),
      albumId: album.id,
      title: album.title,
      coverItemId: cover,
      photoCount: photos.length,
      video,
    });
  }
  return moments;
}
