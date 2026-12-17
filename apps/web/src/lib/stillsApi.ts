// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

/** A photo as the gallery walls list it. */
export type Still = {
  id: number;
  title: string;
  thumbnailFile: string | null;
  albumId: number | null;
  albumTitle: string | null;
  isFavorite: boolean;
};

export type StillsPage = { photos: Still[]; page: number; pageSize: number; hasMore: boolean };

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Request failed: ${res.status}`);
  return res.json() as Promise<T>;
}

/** Every photo this profile has hearted, newest photo first. */
export function fetchFavouriteStills(page = 1): Promise<StillsPage> {
  return getJson(`/api/stills?page=${page}`);
}

/** Photos from the albums of a performer's scenes. */
export function fetchPerformerPhotos(performerId: number, page = 1): Promise<StillsPage> {
  return getJson(`/api/performers/${performerId}/photos?page=${page}`);
}

/** Hearts or un-hearts a photo — the same per-profile favourite a video has. */
export async function setPhotoFavourite(id: number, isFavorite: boolean): Promise<void> {
  const res = await fetch(`/api/media-items/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ isFavorite }),
  });
  if (!res.ok) throw new Error(`Failed to save favourite: ${res.status}`);
}
