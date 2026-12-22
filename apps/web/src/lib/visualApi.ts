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
