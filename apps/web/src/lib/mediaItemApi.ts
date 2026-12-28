// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import type React from "react";
import { focalStyle } from "./reposition";
export type Tag = { id: number; name: string; color: string | null };
export type Performer = {
  id: number;
  name: string;
  /** How old they were when this item was released; null when either date is unknown. */
  ageAtRelease?: number | null;
};

export type VideoMetadata = {
  width?: number;
  height?: number;
  codec?: string;
  audioCodec?: string | null;
  containerFormat?: string;
};

export type PhotoMetadata = {
  cameraModel?: string | null;
  gps?: { latitude: number; longitude: number } | null;
};

export type MediaItemDetail = {
  id: number;
  itemType: "video" | "photo" | "folder";
  title: string;
  /** "filename" while the title is still the tidied file name; "user" once set. */
  titleSource?: "filename" | "user";
  description: string | null;
  performers: Performer[];
  isFavorite: boolean;
  kind: "video" | "movie" | "series";
  thumbnailFile: string | null;
  /** How the thumbnail is framed wherever it's shown. Display only. */
  thumbnailPositionX: number;
  thumbnailPositionY: number;
  thumbnailScale: number;
  /**
   * This item's own tile shape, or null to follow the Appearance setting.
   *
   * Null rather than a copy of the current global value, so changing the
   * Appearance setting later still moves every tile that was never set by
   * hand.
   */
  tileShape: "landscape" | "portrait" | null;
  /** 1–5 stars, or null when not rated. */
  rating: number | null;
  studio: string | null;
  studioSource: "scanner" | "user";
  performersSource: "scanner" | "user";
  durationSeconds: number | null;
  playbackWarning: string | null;
  tags: Tag[];
  takenAt: string | null;
  /** Release date, ISO "YYYY-MM-DD", or null. */
  releaseDate: string | null;
  /** The StashDB scene it was synced from, or null: Re-sync opens straight on it. */
  stashdbSceneId?: string | null;
  createdAt: string;
  extraMetadata: VideoMetadata | PhotoMetadata | null;
  lastPositionSeconds: number;
  /** Whether it's been played to the end (or marked watched by hand). */
  watched: boolean;
  watchedAt: string | null;
  playCount: number;
  seriesId: number | null;
  seasonNumber: number | null;
  episodeNumber: number | null;
  episodeTitle: string | null;
  /** When the owner marked it organised, or null. Library-wide. */
  organisedAt: string | null;
  /** How many times the current profile has counted it. */
  oCount: number;
  /** When the current profile saved it to Watch Later, or null. */
  watchLaterAt: string | null;
  /** Detail responses only — the current profile's private note, or null. */
  note?: string | null;
  /** Detail responses only — the source file's own dates and size. */
  fileModifiedAt?: string | null;
  fileSizeBytes?: number | null;
  /**
   * Detail responses only — even volume's gain in dB for this video, from
   * the sound scene reading measured; null until it has been read.
   */
  gainDb?: number | null;
  /**
   * Detail responses only — Hide logo: the strip holding the studio's
   * watermark (a fraction of the picture, from one edge) and whether it is
   * cropped off while playing. Null when no watermark was found.
   */
  logoCrop?: LogoCrop | null;
};

/** Where a watermark is cropped from, and how much of the picture goes with it. */
export type LogoCrop = { edge: "top" | "bottom" | "left" | "right"; fraction: number; hidden: boolean };

/**
 * Thumbnail URL for an item, carrying a version token.
 *
 * The endpoint is served `immutable` for a year, so without a token that
 * changes, replacing a thumbnail would leave every browser showing the old
 * one indefinitely. The uploaded filename carries a random suffix, which
 * makes the new URL distinct from the old.
 */
/**
 * Bump to retire every cached image in every browser at once.
 *
 * Image routes send `Cache-Control: immutable, max-age=31536000`, which is
 * right for the picture and was briefly catastrophic for the failures: the
 * header is set on the reply *before* the file is streamed, so an error sent
 * afterwards inherited it. Browsers were told to remember those failures for
 * a year, and `immutable` means they won't even revalidate. Nothing
 * server-side can evict that — only a different URL can, which is what this
 * is for.
 */
export const IMAGE_EPOCH = "2";

/**
 * The `v` token changes the URL when the image behind it changes, so a
 * replaced thumbnail defeats the browser cache with no invalidation logic.
 */
/**
 * How big a thumbnail to fetch. Posters are full 1080p frames; a page of
 * cards asking for every one at full size decoded over 200 MB of pixels,
 * which made Safari on an iPhone kill the tab and reload it in a loop. Most
 * places show a thumbnail a few hundred pixels wide, so the default is a
 * copy 640 wide — sharp at 2x up to about 320 CSS pixels.
 *
 * - "small" (320): avatars, chips, list rows
 * - "medium" (640): cards and tiles — the default
 * - "large" (960): a picture filling a phone's width, or a big card
 * - "full": a backdrop filling a wide screen, the player's poster
 */
export type ThumbnailSize = "small" | "medium" | "large" | "full";

const THUMBNAIL_WIDTHS: Record<ThumbnailSize, number | null> = {
  small: 320,
  medium: 640,
  large: 960,
  full: null,
};

export function thumbnailUrl(
  item: { id: number; thumbnailFile?: string | null },
  size: ThumbnailSize = "medium",
): string {
  const version = item.thumbnailFile ?? "auto";
  const width = THUMBNAIL_WIDTHS[size];
  return `/api/media-items/${item.id}/thumbnail?v=${version}&e=${IMAGE_EPOCH}${width ? `&w=${width}` : ""}`;
}

/** Full size on a wide screen, "large" on a phone: for backdrops that fill the screen. */
export function backdropSize(): ThumbnailSize {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return "large";
  return window.matchMedia("(min-width: 768px)").matches ? "full" : "large";
}

export async function uploadThumbnail(id: number, file: File): Promise<void> {
  const body = new FormData();
  body.append("file", file);
  const res = await fetch(`/api/media-items/${id}/thumbnail`, { method: "POST", body });
  if (!res.ok) {
    const detail = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(detail?.error ?? `Upload failed: ${res.status}`);
  }
}

export async function resetThumbnail(id: number): Promise<void> {
  const res = await fetch(`/api/media-items/${id}/thumbnail`, { method: "DELETE" });
  if (!res.ok) throw new Error(`Failed to reset thumbnail: ${res.status}`);
}

/**
 * Inline style applying an item's chosen thumbnail framing.
 *
 * Every surface that shows a thumbnail uses this — tile, hero, hover card,
 * modal backdrop — so one framing decision holds everywhere the image
 * appears, rather than each place cropping it its own way.
 *
 * That works because the stored pair is a *focal point*, not an offset tuned
 * for one frame: `object-position: p%` puts the source point at fraction p at
 * fraction p of the frame whatever its shape, so the subject cannot be cropped
 * out at any ratio. `focalStyle` carries the proof.
 *
 * Returns undefined when the framing is untouched, so React doesn't attach a
 * style attribute to hundreds of grid images that don't need one.
 */
export function framingStyle(item: {
  thumbnailPositionX?: number;
  thumbnailPositionY?: number;
  thumbnailScale?: number;
}): React.CSSProperties | undefined {
  const x = item.thumbnailPositionX ?? 50;
  const y = item.thumbnailPositionY ?? 50;
  const scale = item.thumbnailScale ?? 100;
  if (x === 50 && y === 50 && scale === 100) return undefined;

  return focalStyle({ x, y }, scale);
}

export async function fetchItem(id: number): Promise<MediaItemDetail> {
  const res = await fetch(`/api/media-items/${id}`);
  if (!res.ok) throw new Error(`Failed to load item: ${res.status}`);
  return res.json();
}

export async function updateItem(
  id: number,
  patch: {
    title?: string;
    description?: string | null;
    /** `YYYY-MM-DD`, or null to clear. */
    releaseDate?: string | null;
    isFavorite?: boolean;
    kind?: string;
    studio?: string | null;
    thumbnailPositionX?: number;
    thumbnailPositionY?: number;
    thumbnailScale?: number;
    tileShape?: "landscape" | "portrait" | null;
    rating?: number | null;
    seriesId?: number | null;
    seasonNumber?: number | null;
    episodeNumber?: number | null;
    episodeTitle?: string | null;
  }
) {
  const res = await fetch(`/api/media-items/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error(`Failed to update item: ${res.status}`);
}

export async function savePerformers(
  id: number,
  performerNames: string[]
): Promise<{ performers: Performer[] }> {
  const res = await fetch(`/api/media-items/${id}/performers`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ performerNames }),
  });
  if (!res.ok) throw new Error(`Failed to save muses: ${res.status}`);
  return res.json();
}

export async function saveTags(id: number, tagNames: string[]): Promise<{ tags: Tag[] }> {
  const res = await fetch(`/api/media-items/${id}/tags`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tagNames }),
  });
  if (!res.ok) throw new Error(`Failed to save tags: ${res.status}`);
  return res.json();
}

// Fire-and-forget by design at call sites — losing an occasional progress
// tick isn't worth surfacing an error for, unlike the edit actions above.
// `started` marks the first report of a play, which the activity log records.
export async function savePlaybackPosition(
  id: number,
  positionSeconds: number,
  started = false,
): Promise<void> {
  await fetch(`/api/media-items/${id}/playback`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(started ? { positionSeconds, started: true } : { positionSeconds }),
    // Lets the request finish when the page is closing, which is exactly when
    // the last few seconds of progress would otherwise be lost.
    keepalive: true,
  });
}

/**
 * Marks an item watched or unwatched.
 *
 * Deliberately not folded into `savePlaybackPosition`: that fires every few
 * seconds during playback, and incrementing a play count there would count a
 * single viewing dozens of times.
 */
export async function setWatched(id: number, watched: boolean): Promise<void> {
  const res = await fetch(`/api/media-items/${id}/watched`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ watched }),
  });
  if (!res.ok) throw new Error(`Failed to update watched state: ${res.status}`);
}

/** Puts an item on the current profile's Watch Later list, or takes it off. */
export async function setWatchLater(id: number, watchLater: boolean): Promise<void> {
  const res = await fetch(`/api/media-items/${id}/watch-later`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ watchLater }),
  });
  if (!res.ok) throw new Error(`Failed to update Watch Later: ${res.status}`);
}

/** Sets the current profile's private note on an item; null clears it. */
export async function setItemNote(id: number, note: string | null): Promise<void> {
  const res = await fetch(`/api/media-items/${id}/note`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ note }),
  });
  if (!res.ok) throw new Error(`Failed to save the note: ${res.status}`);
}

/**
 * Hide logo for one video: true or false is its own choice, null follows its
 * studio. Owner only. Resolves to the crop as it now stands.
 */
export async function setHideLogo(id: number, hide: boolean | null): Promise<LogoCrop | null> {
  const res = await fetch(`/api/media-items/${id}/hide-logo`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ hide }),
  });
  if (!res.ok) throw new Error(`Failed to update Hide logo: ${res.status}`);
  return ((await res.json()) as { logoCrop: LogoCrop | null }).logoCrop;
}

/** Marks an item organised, or takes the mark back. Owner only. */
export async function setOrganised(id: number, organised: boolean): Promise<void> {
  const res = await fetch(`/api/media-items/${id}/organised`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ organised }),
  });
  if (!res.ok) throw new Error(`Failed to update organised state: ${res.status}`);
}

/** Adds one to the current profile's O-count; resolves to the new total. */
export async function addO(id: number): Promise<number> {
  const res = await fetch(`/api/media-items/${id}/o`, { method: "POST" });
  if (!res.ok) throw new Error(`Failed to count: ${res.status}`);
  return ((await res.json()) as { oCount: number }).oCount;
}

/** Takes back the most recent count; resolves to the new total. */
export async function removeO(id: number): Promise<number> {
  const res = await fetch(`/api/media-items/${id}/o`, { method: "DELETE" });
  if (!res.ok) throw new Error(`Failed to undo the count: ${res.status}`);
  return ((await res.json()) as { oCount: number }).oCount;
}

export async function reorderCollectionItems(
  collectionId: number,
  orderedIds: number[],
): Promise<void> {
  const res = await fetch(`/api/collections/${collectionId}/items/reorder`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ orderedIds }),
  });
  if (!res.ok) throw new Error(`Failed to reorder: ${res.status}`);
}
