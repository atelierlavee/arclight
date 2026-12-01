// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

/** A new scene on StashDB from someone this profile follows. */
export type Release = {
  sceneId: string;
  title: string | null;
  date: string | null;
  image: string | null;
  url: string;
  studio: string | null;
  performers: string[];
};

export type ReleasesResponse = {
  configured: boolean;
  checkedAt: string | null;
  releases: Release[];
  /** Followed performers and studios not linked to StashDB, so not checked. */
  unlinked: { kind: "performer" | "studio"; id: number; name: string }[];
};

export async function fetchReleases(): Promise<ReleasesResponse> {
  const res = await fetch("/api/stashdb/releases");
  if (!res.ok) throw new Error(`Could not load new releases: ${res.status}`);
  return res.json();
}

export async function checkReleases(): Promise<{ checked: number; found: number }> {
  const res = await fetch("/api/stashdb/releases/check", { method: "POST" });
  if (!res.ok) throw new Error(`Could not check StashDB: ${res.status}`);
  return res.json();
}

export async function dismissRelease(sceneId: string): Promise<void> {
  const res = await fetch(`/api/stashdb/releases/${encodeURIComponent(sceneId)}/dismiss`, { method: "PUT" });
  if (!res.ok) throw new Error(`Could not dismiss: ${res.status}`);
}
