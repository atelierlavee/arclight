// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import type { PerformerFacts, PerformerGender } from "./performerApi";

/** A StashDB match, shaped like the facts this app stores. */
export type StashDbPerformer = {
  id: string;
  name: string;
  disambiguation: string | null;
  url: string;
  gender: PerformerGender | null;
} & Omit<PerformerFacts, "gender">;

async function failure(res: Response, fallback: string): Promise<Error> {
  const detail = (await res.json().catch(() => null)) as { error?: string } | null;
  return new Error(detail?.error ?? `${fallback}: ${res.status}`);
}

export async function fetchStashDbStatus(): Promise<{ configured: boolean }> {
  const res = await fetch("/api/stashdb");
  if (!res.ok) throw await failure(res, "Failed to load StashDB status");
  return res.json();
}

export async function searchStashDbPerformers(name: string): Promise<StashDbScenePerformer[]> {
  const res = await fetch(`/api/stashdb/performers?q=${encodeURIComponent(name)}`);
  if (!res.ok) throw await failure(res, "StashDB lookup failed");
  return ((await res.json()) as { performers: StashDbScenePerformer[] }).performers;
}

/** One StashDB performer by id: a linked performer's lookup opens straight on them. */
export async function fetchStashDbPerformer(stashdbId: string): Promise<StashDbScenePerformer> {
  const res = await fetch(`/api/stashdb/performers/${encodeURIComponent(stashdbId)}`);
  if (!res.ok) throw await failure(res, "StashDB lookup failed");
  return ((await res.json()) as { performer: StashDbScenePerformer }).performer;
}

/** Links a performer to their StashDB entry, and with `photo` takes StashDB's photo too. */
export async function linkStashDbPerformer(performerId: number, stashdbId: string, photo: boolean): Promise<void> {
  const res = await fetch(`/api/performers/${performerId}/stashdb`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ stashdbId, photo }),
  });
  if (!res.ok) throw await failure(res, "Could not link the performer");
}

/** A name from a scene match, and whether the library already has it. */
export type StashDbName = { name: string; inLibrary: boolean };

export type StashDbScene = {
  id: string;
  title: string | null;
  details: string | null;
  date: string | null;
  url: string;
  /** The scene's cover on StashDB (largest landscape image), or null when it has none. */
  image: string | null;
  studio: StashDbName | null;
  performers: StashDbName[];
  tags: StashDbName[];
};

export async function searchStashDbScenes(title: string): Promise<StashDbScene[]> {
  const res = await fetch(`/api/stashdb/scenes?q=${encodeURIComponent(title)}`);
  if (!res.ok) throw await failure(res, "StashDB lookup failed");
  return ((await res.json()) as { scenes: StashDbScene[] }).scenes;
}

// ---------------------------------------------------------------------------
// Sync: one StashDB scene fills the video, its cast, its studio and network.
// ---------------------------------------------------------------------------

/** A performer in a scene, with their StashDB facts and photo. */
export type StashDbScenePerformer = StashDbPerformer & { image: string | null };

export type StashDbFullScene = {
  id: string;
  title: string | null;
  details: string | null;
  /** A full YYYY-MM-DD date, or null. */
  date: string | null;
  url: string;
  image: string | null;
  studio: { id: string; name: string; network: { id: string; name: string } | null } | null;
  performers: StashDbScenePerformer[];
  tags: string[];
};

/** What the library already has of a scene, from the server. */
export type SyncLibrary = {
  performers: {
    stashdbId: string;
    performerId: number | null;
    libraryName: string | null;
    onVideo: boolean;
    hasPhoto: boolean;
    fills: string[];
  }[];
  studio: { studioId: number | null; libraryName: string | null; hasNetwork: boolean; networkInLibrary: boolean } | null;
  tags: { name: string; inLibrary: boolean; onVideo: boolean }[];
  /** Chapters come from ThePornDB: whether a key is set, and how many the video has now. */
  chapters: { available: boolean; current: number };
};

export type SyncChoices = {
  title: boolean;
  details: boolean;
  date: boolean;
  cover: boolean;
  studio: boolean;
  network: boolean;
  profiles: boolean;
  performers: string[];
  tags: string[];
  chapters: boolean;
};

export type ChapterLookup =
  | { status: "found"; count: number }
  | { status: "no-match" | "missing-details" | "failed" | "skipped" };

export type SyncResult = { changed: string[]; chapters: ChapterLookup | null; warnings: string[] };

export async function fetchStashDbScene(
  sceneId: string,
  itemId: number,
): Promise<{ scene: StashDbFullScene; library: SyncLibrary }> {
  const res = await fetch(`/api/stashdb/scenes/${encodeURIComponent(sceneId)}?itemId=${itemId}`);
  if (!res.ok) throw await failure(res, "StashDB lookup failed");
  return res.json();
}

/** Applies what is ticked. Only the scene id is sent; the server fetches the scene itself. */
export async function syncItem(itemId: number, sceneId: string, choices: SyncChoices): Promise<SyncResult> {
  const res = await fetch(`/api/media-items/${itemId}/sync`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sceneId, choices }),
  });
  if (!res.ok) throw await failure(res, "Sync failed");
  return res.json();
}

/** Puts an approved video back in the Inbox, to sync it and mark it done again. */
export async function moveBackToInbox(itemId: number): Promise<void> {
  const res = await fetch("/api/inbox/untriage", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ids: [itemId] }),
  });
  if (!res.ok) throw await failure(res, "Could not move it back to the Inbox");
}

/** A studio on StashDB, to link one of ours to. */
export type StashDbStudio = {
  id: string;
  name: string;
  /** Its network, to tell apart studios with similar names. */
  parent: string | null;
  image: string | null;
  url: string | null;
};

export async function searchStashDbStudios(term: string): Promise<StashDbStudio[]> {
  const res = await fetch(`/api/stashdb/studios?q=${encodeURIComponent(term)}`);
  if (!res.ok) throw await failure(res, "StashDB lookup failed");
  return (await res.json()).studios;
}

/** Links a studio to its StashDB entry, or unlinks it with null. */
export async function linkStashDbStudio(studioId: number, stashdbId: string | null): Promise<void> {
  const res = await fetch(`/api/studios/${studioId}/stashdb`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ stashdbId }),
  });
  if (!res.ok) throw await failure(res, "Could not link the studio");
}
