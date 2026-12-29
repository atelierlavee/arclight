// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

/**
 * Visual search (server: ai/visualSearch.ts): photos and moments inside
 * videos found by what the picture shows. Off unless the server's local AI is
 * on; then every call here returns empty lists rather than failing, so the
 * groups that use them simply don't appear.
 */

export type PhotoHit = {
  id: number;
  title: string;
  albumId: number | null;
  albumTitle: string | null;
};

/** A cell of a video's seek-bar sprite: the frame a moment was found in. */
export type FrameTile = { url: string; x: number; y: number; width: number; height: number };

export type MomentHit = {
  /** The video. */
  id: number;
  title: string;
  /** The second the moment is at; the video opens there. */
  atSeconds: number;
  frame: FrameTile | null;
  performers?: { id: number; name: string }[];
};

export type VisualResults = { photos: PhotoHit[]; moments: MomentHit[] };

const EMPTY: VisualResults = { photos: [], moments: [] };

export async function fetchVisual(q: string): Promise<VisualResults> {
  try {
    const res = await fetch(`/api/search/visual?q=${encodeURIComponent(q)}`);
    return res.ok ? ((await res.json()) as VisualResults) : EMPTY;
  } catch {
    return EMPTY;
  }
}

export async function fetchSimilarPhotos(id: number): Promise<PhotoHit[]> {
  try {
    const res = await fetch(`/api/photos/${id}/similar`);
    return res.ok ? ((await res.json()) as { photos: PhotoHit[] }).photos : [];
  } catch {
    return [];
  }
}

/** Why a list came back empty (server: ai/visualSearch.ts NoMatch). */
export type NoMatch = "notIndexed" | "noVideo" | "noPhotos" | "nothing";

async function getOr<T>(url: string, fallback: T): Promise<T> {
  try {
    const res = await fetch(url);
    return res.ok ? ((await res.json()) as T) : fallback;
  } catch {
    return fallback;
  }
}

/** Moments in other videos that look like this second of one, optionally one muse's. */
export function fetchSimilarMoments(
  videoId: number,
  atSeconds: number,
  performerId: number | null,
): Promise<{ moments: MomentHit[]; reason: NoMatch | null }> {
  const muse = performerId === null ? "" : `&performerId=${performerId}`;
  return getOr(`/api/media-items/${videoId}/similar-moments?t=${Math.floor(atSeconds)}${muse}`, {
    moments: [],
    reason: "nothing",
  });
}

/** The photos of this video's own set that look most like this second of it. */
export function fetchMatchingPhotos(
  videoId: number,
  atSeconds: number,
): Promise<{ photos: PhotoHit[]; reason: NoMatch | null }> {
  return getOr(`/api/media-items/${videoId}/matching-photos?t=${Math.floor(atSeconds)}`, {
    photos: [],
    reason: "nothing",
  });
}

/** Whether a photo has a video to look in. */
export async function fetchPhotoHasVideo(photoId: number): Promise<boolean> {
  return (await getOr(`/api/photos/${photoId}/moment?check=1`, { available: false })).available;
}

/** The second of the photo's own video that looks most like it; `same` when it is very likely that moment. */
export function fetchPhotoMoment(photoId: number): Promise<{
  moment: { id: number; atSeconds: number; same: boolean } | null;
  reason: NoMatch | null;
}> {
  return getOr(`/api/photos/${photoId}/moment`, { moment: null, reason: "nothing" });
}
