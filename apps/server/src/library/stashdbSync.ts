// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { db } from "../db/client.js";
import { mediaItemMarkers, mediaItemPerformers, mediaItemTags, mediaItems, performers, studios, tags } from "../db/schema.js";
import { lookUpChapters, type ChapterLookup } from "../api/markers.js";
import { getTpdbKey } from "../metadata/tpdb.js";
import { logActivity } from "../activity/log.js";
import { parsePerformerDetails, type PerformerDetailsBody } from "../api/performerDetails.js";
import { deleteItemThumbnail, saveItemThumbnail } from "../media/itemThumbnails.js";
import { savePerformerImage } from "../media/performerImages.js";
import { downloadStashDbImage, type StashDbFullScene, type StashDbScenePerformer } from "../metadata/stashdb.js";
import { normalizeName } from "../scanner/performerNames.js";
import { fileByStudio, refileStudio } from "./studioCategory.js";

/**
 * One sync per video: a StashDB scene, picked once, fills in the video, its
 * cast, its studio and that studio's network, linked by StashDB id so nothing
 * is searched for twice.
 *
 * `preview` says what a sync would change; `applySync` does the ticked part.
 * The rules both follow:
 * - performers and studios are matched by StashDB id first, then by name, so
 *   a renamed one is still recognised and a namesake is not duplicated;
 * - a performer's facts and photo only ever fill gaps, never overwrite;
 * - a network is only set on a studio that has none;
 * - tags are matched without regard to case.
 */

/** The facts a sync can fill on a performer, in the shape the PATCH route validates. */
const FACT_FIELDS = [
  "gender",
  "birthdate",
  "country",
  "ethnicity",
  "hairColor",
  "eyeColor",
  "heightCm",
  "measurements",
  "tattoos",
  "piercings",
  "careerStart",
  "careerEnd",
] as const;
type FactField = (typeof FACT_FIELDS)[number];
type Facts = Pick<Partial<typeof performers.$inferInsert>, FactField>;

type PerformerRow = typeof performers.$inferSelect;
type StudioRow = typeof studios.$inferSelect;

async function findPerformer(stashdbId: string, name: string): Promise<PerformerRow | null> {
  const [byId] = await db.select().from(performers).where(eq(performers.stashdbId, stashdbId));
  if (byId) return byId;
  const [byName] = await db
    .select()
    .from(performers)
    .where(sql`lower(${performers.name}) = lower(${normalizeName(name)})`);
  return byName ?? null;
}

async function findStudio(stashdbId: string, name: string): Promise<StudioRow | null> {
  const [byId] = await db.select().from(studios).where(eq(studios.stashdbId, stashdbId));
  if (byId) return byId;
  const [byName] = await db
    .select()
    .from(studios)
    .where(sql`lower(${studios.name}) = lower(${normalizeName(name)})`);
  return byName ?? null;
}

/** The StashDB facts that are valid and would fill a gap on `existing` (all of them for a new performer). */
function factsToFill(source: StashDbScenePerformer, existing: PerformerRow | null): Facts {
  const body: PerformerDetailsBody = {};
  for (const field of FACT_FIELDS) {
    const value = source[field];
    if (value === null || value === undefined) continue;
    if (existing && existing[field] !== null) continue;
    (body as Record<string, unknown>)[field] = value;
  }
  // Validated one field at a time, so one odd value (a career end before its
  // start) drops that field rather than the whole profile.
  const out: Facts = {};
  for (const [field, value] of Object.entries(body)) {
    const parsed = parsePerformerDetails({ [field]: value } as PerformerDetailsBody);
    if (parsed.ok) Object.assign(out, parsed.value);
  }
  const start = out.careerStart ?? existing?.careerStart ?? null;
  const end = out.careerEnd ?? existing?.careerEnd ?? null;
  if (start !== null && end !== null && start > end) {
    delete out.careerStart;
    delete out.careerEnd;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Preview
// ---------------------------------------------------------------------------

export type SyncPreview = {
  performers: {
    stashdbId: string;
    /** The library performer this is, or null when the sync would create one. */
    performerId: number | null;
    libraryName: string | null;
    onVideo: boolean;
    hasPhoto: boolean;
    /** Facts the sync would fill (gaps only). */
    fills: string[];
  }[];
  studio: {
    studioId: number | null;
    libraryName: string | null;
    hasNetwork: boolean;
    networkInLibrary: boolean;
  } | null;
  tags: { name: string; inLibrary: boolean; onVideo: boolean }[];
  /** Chapters come from ThePornDB: whether a key is set, and how many the video has now. */
  chapters: { available: boolean; current: number };
};

export async function previewSync(scene: StashDbFullScene, itemId: number | null): Promise<SyncPreview> {
  const onVideoPerformers = new Set<number>();
  const onVideoTags = new Set<string>();
  if (itemId !== null) {
    for (const row of await db
      .select({ id: mediaItemPerformers.performerId })
      .from(mediaItemPerformers)
      .where(eq(mediaItemPerformers.mediaItemId, itemId))) {
      onVideoPerformers.add(row.id);
    }
    for (const row of await db
      .select({ name: tags.name })
      .from(mediaItemTags)
      .innerJoin(tags, eq(tags.id, mediaItemTags.tagId))
      .where(eq(mediaItemTags.mediaItemId, itemId))) {
      onVideoTags.add(row.name.toLowerCase());
    }
  }

  const performerPreview = await Promise.all(
    scene.performers.map(async (p) => {
      const existing = await findPerformer(p.id, p.name);
      return {
        stashdbId: p.id,
        performerId: existing?.id ?? null,
        libraryName: existing?.name ?? null,
        onVideo: existing ? onVideoPerformers.has(existing.id) : false,
        hasPhoto: existing?.imageFile != null,
        fills: Object.keys(factsToFill(p, existing)),
      };
    }),
  );

  let studioPreview: SyncPreview["studio"] = null;
  if (scene.studio) {
    const existing = await findStudio(scene.studio.id, scene.studio.name);
    const network = scene.studio.network ? await findStudio(scene.studio.network.id, scene.studio.network.name) : null;
    studioPreview = {
      studioId: existing?.id ?? null,
      libraryName: existing?.name ?? null,
      hasNetwork: existing?.parentId != null,
      networkInLibrary: network !== null,
    };
  }

  const lowered = scene.tags.map((name) => name.toLowerCase());
  const known = lowered.length
    ? new Set(
        (
          await db
            .select({ name: tags.name })
            .from(tags)
            .where(inArray(sql`lower(${tags.name})`, lowered))
        ).map((row) => row.name.toLowerCase()),
      )
    : new Set<string>();

  const [{ current }] =
    itemId === null
      ? [{ current: 0 }]
      : await db
          .select({ current: sql<number>`count(*)::int` })
          .from(mediaItemMarkers)
          .where(eq(mediaItemMarkers.mediaItemId, itemId));

  return {
    performers: performerPreview,
    studio: studioPreview,
    chapters: { available: getTpdbKey() !== null, current },
    tags: scene.tags.map((name) => ({
      name,
      inLibrary: known.has(name.toLowerCase()),
      onVideo: onVideoTags.has(name.toLowerCase()),
    })),
  };
}

// ---------------------------------------------------------------------------
// Apply
// ---------------------------------------------------------------------------

export type SyncChoices = {
  title?: boolean;
  details?: boolean;
  date?: boolean;
  cover?: boolean;
  studio?: boolean;
  network?: boolean;
  /** StashDB ids of the performers to put on the video. */
  performers?: string[];
  /** Fill those performers' empty facts and missing photos. */
  profiles?: boolean;
  /** Tag names, as StashDB spells them. */
  tags?: string[];
  /** Look the video's chapters up on ThePornDB with the confirmed studio and date. */
  chapters?: boolean;
};

export type SyncResult = {
  changed: string[];
  /** What the chapter lookup found, when it was asked for. */
  chapters: ChapterLookup | null;
  /** Images that could not be fetched; the rest of the sync still applied. */
  warnings: string[];
};

const MAX_TAG_LENGTH = 100;

export async function applySync(
  item: { id: number; title: string; thumbnailFile: string | null },
  scene: StashDbFullScene,
  choices: SyncChoices,
): Promise<SyncResult> {
  const changed: string[] = [];
  const warnings: string[] = [];
  const chosenPerformers = scene.performers.filter((p) => choices.performers?.includes(p.id));
  const sceneTagsLower = new Map(scene.tags.map((name) => [name.toLowerCase(), name]));
  const chosenTags = [
    ...new Set(
      (choices.tags ?? [])
        .map((name) => sceneTagsLower.get(name.toLowerCase()))
        .filter((name): name is string => name !== undefined && name.length <= MAX_TAG_LENGTH),
    ),
  ];

  // Resolved before the transaction: reads only, and the ids decide what the
  // transaction writes.
  const performerMatches = await Promise.all(
    chosenPerformers.map(async (p) => ({ source: p, existing: await findPerformer(p.id, p.name) })),
  );
  const studioMatch = choices.studio && scene.studio ? await findStudio(scene.studio.id, scene.studio.name) : null;
  const networkMatch =
    choices.network && scene.studio?.network
      ? await findStudio(scene.studio.network.id, scene.studio.network.name)
      : null;

  let studioId: number | null = null;
  let networkSet = false;
  const performerIds: { id: number; source: StashDbScenePerformer; hadPhoto: boolean }[] = [];

  await db.transaction(async (tx) => {
    // Studio, then its network.
    if (choices.studio && scene.studio) {
      let studio = studioMatch;
      if (!studio) {
        [studio] = await tx
          .insert(studios)
          .values({ name: normalizeName(scene.studio.name), origin: "user", stashdbId: scene.studio.id })
          .returning();
      } else if (studio.stashdbId === null) {
        await tx.update(studios).set({ stashdbId: scene.studio.id }).where(eq(studios.id, studio.id));
      }
      studioId = studio.id;

      if (choices.network && scene.studio.network && studio.parentId === null) {
        let network = networkMatch;
        if (!network) {
          // A network has no videos of its own, so it is the user's: the
          // scanner's cleanup of empty studios must leave it alone.
          [network] = await tx
            .insert(studios)
            .values({ name: normalizeName(scene.studio.network.name), origin: "user", stashdbId: scene.studio.network.id })
            .returning();
        } else if (network.stashdbId === null) {
          await tx.update(studios).set({ stashdbId: scene.studio.network.id }).where(eq(studios.id, network.id));
        }
        if (network.id !== studio.id) {
          await tx.update(studios).set({ parentId: network.id }).where(eq(studios.id, studio.id));
          networkSet = true;
          changed.push(`network ${network.name}`);
        }
      }
    }

    // The video's own fields.
    const patch: Partial<typeof mediaItems.$inferInsert> = {
      stashdbSceneId: scene.id,
      stashdbSyncedAt: new Date(),
      updatedAt: new Date(),
    };
    if (choices.title && scene.title) {
      patch.title = scene.title.trim();
      patch.titleSource = "user";
      changed.push("title");
    }
    if (choices.details && scene.details) {
      patch.description = scene.details;
      changed.push("details");
    }
    if (choices.date && scene.date) {
      patch.releaseDate = scene.date;
      changed.push("release date");
    }
    if (studioId !== null) {
      patch.studioId = studioId;
      patch.studioSource = "user";
      changed.push("studio");
    }

    // Performers: matched or created, then added to the video. Added, not
    // replaced: someone already on the video stays.
    for (const { source, existing } of performerMatches) {
      let row = existing;
      const fills = choices.profiles ? factsToFill(source, existing) : {};
      if (!row) {
        [row] = await tx
          .insert(performers)
          .values({ name: normalizeName(source.name), origin: "user", stashdbId: source.id, ...fills })
          .returning();
      } else {
        const update: Partial<typeof performers.$inferInsert> = { ...fills };
        if (row.stashdbId === null) update.stashdbId = source.id;
        if (Object.keys(update).length > 0) {
          await tx.update(performers).set(update).where(eq(performers.id, row.id));
        }
      }
      performerIds.push({ id: row.id, source, hadPhoto: row.imageFile !== null });
    }
    if (performerIds.length > 0) {
      await tx
        .insert(mediaItemPerformers)
        .values(performerIds.map(({ id }) => ({ mediaItemId: item.id, performerId: id })))
        .onConflictDoNothing();
      patch.performersSource = "user";
      changed.push(`performers (${performerIds.length})`);
    }

    // Tags, matched without regard to case so StashDB's spelling never
    // creates a near-duplicate of one you already have.
    if (chosenTags.length > 0) {
      const lowered = chosenTags.map((name) => name.toLowerCase());
      const existing = await tx
        .select()
        .from(tags)
        .where(inArray(sql`lower(${tags.name})`, lowered));
      const have = new Set(existing.map((tag) => tag.name.toLowerCase()));
      const missing = chosenTags.filter((name) => !have.has(name.toLowerCase()));
      if (missing.length > 0) {
        await tx.insert(tags).values(missing.map((name) => ({ name }))).onConflictDoNothing({ target: tags.name });
      }
      const all = await tx
        .select({ id: tags.id })
        .from(tags)
        .where(inArray(sql`lower(${tags.name})`, lowered));
      await tx
        .insert(mediaItemTags)
        .values(all.map((tag) => ({ mediaItemId: item.id, tagId: tag.id })))
        .onConflictDoNothing();
      changed.push(`tags (${chosenTags.length})`);
    }

    await tx.update(mediaItems).set(patch).where(eq(mediaItems.id, item.id));
  });

  // Filing follows the new studio and network, as an edit by hand does.
  if (studioId !== null) await fileByStudio([item.id]);
  if (networkSet && studioId !== null) await refileStudio(studioId);

  // Pictures last: a download can fail without undoing the details above.
  if (choices.cover && scene.image) {
    try {
      const fileName = await saveItemThumbnail(await downloadStashDbImage(scene.image), item.id);
      await db.update(mediaItems).set({ thumbnailFile: fileName }).where(eq(mediaItems.id, item.id));
      await deleteItemThumbnail(item.thumbnailFile);
      changed.push("cover");
    } catch {
      warnings.push("The cover could not be downloaded.");
    }
  }
  if (choices.profiles) {
    for (const { id, source, hadPhoto } of performerIds) {
      if (hadPhoto || !source.image) continue;
      try {
        const fileName = await savePerformerImage(await downloadStashDbImage(source.image), id, "avatar");
        // Only if still empty: a photo set in the meantime wins.
        await db
          .update(performers)
          .set({ imageFile: fileName })
          .where(and(eq(performers.id, id), isNull(performers.imageFile)));
      } catch {
        warnings.push(`${source.name}'s photo could not be downloaded.`);
      }
    }
  }

  // Chapters last, with the studio and date this sync just confirmed: a sure
  // match where the first-open guess had nothing reliable to go on.
  let chapters: ChapterLookup | null = null;
  const tpdbKey = getTpdbKey();
  if (choices.chapters && tpdbKey) {
    chapters = await lookUpChapters(item.id, tpdbKey, { force: true });
    if (chapters.status === "found") changed.push(`chapters (${chapters.count})`);
    if (chapters.status === "failed") warnings.push("ThePornDB couldn't be reached for chapters.");
  }

  await logActivity(
    "metadata",
    `Synced "${scene.title ?? item.title}" from StashDB`,
    { stashdbSceneId: scene.id, changed },
    item.id,
  );
  return { changed, chapters, warnings };
}
