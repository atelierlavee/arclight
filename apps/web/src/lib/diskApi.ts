// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { qk } from "./queryKeys";

/** A folder on disk with its totals, rolled up from everything under it; see api/disk.ts. */
export type DiskFolder = {
  name: string;
  /** Relative to its scan folder, "/"-separated; "" for the scan folder itself. */
  path: string;
  /** Videos, here and below. */
  files: number;
  /** Photos, here and below: counted apart, never as videos. */
  photos: number;
  /** Everything on disk, videos and photos both. */
  bytes: number;
  photoBytes: number;
  watched: number;
  /** A picture for the folder: a random video under it (a photo when it has none), new on each load. */
  cover: { id: number; thumbnailFile: string | null } | null;
  /** The same from only the files directly in it, for its "Loose files" tile. */
  looseCover: { id: number; thumbnailFile: string | null } | null;
  /** A few random videos from under it, to flick through on hover. */
  previews: { id: number; thumbnailFile: string | null }[];
  /** Videos under it added in the last week (never counting the library's first import). */
  newFiles: number;
  /** When its newest video was added, or null. */
  addedAt: string | null;
  /** Videos under it whose file name a video somewhere else also has. */
  duplicates: number;
  folders: DiskFolder[];
};

export type DiskRoot = DiskFolder & { id: number; fullPath: string };

export type DiskFile = {
  id: number;
  /** The file's name on disk, extension and all. */
  name: string;
  title: string;
  sizeBytes: number;
  durationSeconds: number | null;
  thumbnailFile: string | null;
  modifiedAt: string;
  watched: boolean;
  positionSeconds: number;
  /** When the scanner first saw it. */
  addedAt: string;
  /** Up to three other videos with the same file name, by path from the top of their scan folder. */
  elsewhere: string[];
  /** Loose at the top of a scan folder: the folder (or performer) its name points to. */
  suggestion: { name: string; exists: boolean } | null;
};

/** A video under a folder, for playing it through. */
export type DiskVideo = {
  id: number;
  title: string;
  thumbnailFile: string | null;
  durationSeconds: number | null;
  watched: boolean;
  positionSeconds: number;
};

/** Every video in a folder and below it, in path order. */
export async function fetchDiskVideos(root: number, path: string): Promise<DiskVideo[]> {
  const params = new URLSearchParams({ root: String(root), path });
  const res = await fetch(`/api/disk/videos?${params}`);
  if (!res.ok) throw new Error(`Failed to load videos: ${res.status}`);
  return ((await res.json()) as { videos: DiskVideo[] }).videos;
}

export async function fetchDiskTree(): Promise<{ roots: DiskRoot[] }> {
  const res = await fetch("/api/disk/tree");
  if (!res.ok) throw new Error(`Failed to load folders: ${res.status}`);
  return res.json();
}

export type DiskPhotos = {
  count: number;
  /** The first dozen, in file order. */
  sample: { id: number; thumbnailFile: string | null }[];
  /** The album the scanner made of this folder, if it made one. */
  album: { id: number; title: string } | null;
};

export async function fetchDiskFiles(root: number, path: string): Promise<{ files: DiskFile[]; photos: DiskPhotos }> {
  const params = new URLSearchParams({ root: String(root), path });
  const res = await fetch(`/api/disk/files?${params}`);
  if (!res.ok) throw new Error(`Failed to load files: ${res.status}`);
  return res.json();
}

export function useDiskTree() {
  // Kept until a scan changes it (which invalidates it), not refetched on
  // focus: covers are picked at random, and shouldn't reshuffle mid-browse.
  return useQuery({
    queryKey: qk.disk.tree,
    queryFn: fetchDiskTree,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
}

export function useDiskFiles(root: number | null, path: string) {
  return useQuery({
    queryKey: qk.disk.files(root, path),
    queryFn: () => fetchDiskFiles(root!, path),
    enabled: root !== null,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  });
}

/** The folder at `path` under `root`, or null when it no longer exists. */
export function findFolder(root: DiskFolder, path: string): DiskFolder | null {
  if (!path) return root;
  let folder: DiskFolder | undefined = root;
  for (const segment of path.split("/")) {
    folder = folder.folders.find((f) => f.name === segment);
    if (!folder) return null;
  }
  return folder;
}

/** Each step from the scan folder down to `path`, for the breadcrumb. */
export function crumbs(path: string): { name: string; path: string }[] {
  if (!path) return [];
  const parts = path.split("/");
  return parts.map((name, i) => ({ name, path: parts.slice(0, i + 1).join("/") }));
}

/** The folder above, "" for one directly in the scan folder. */
export function parentPath(path: string): string {
  return path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
}

/** Folders whose name contains `query`, anywhere in the tree, for the tree's filter. */
export function searchFolders(root: DiskFolder, query: string, max = 50): DiskFolder[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const out: DiskFolder[] = [];
  const walk = (folder: DiskFolder) => {
    for (const child of folder.folders) {
      if (out.length >= max) return;
      if (child.name.toLowerCase().includes(needle)) out.push(child);
      walk(child);
    }
  };
  walk(root);
  return out;
}

/** The file's extension in capitals, "MP4", or "" for none. */
export function extension(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 && dot > name.length - 7 ? name.slice(dot + 1).toUpperCase() : "";
}

/** How the videos in a folder can be ordered. */
export const FILE_SORTS = [
  { key: "name", label: "Name" },
  { key: "size", label: "Size" },
  { key: "length", label: "Length" },
  { key: "added", label: "Added" },
  { key: "unwatched", label: "Unwatched first" },
] as const;
export type FileSort = (typeof FILE_SORTS)[number]["key"];

/** The files in the chosen order (biggest, longest and newest first), ties by name. */
export function sortFiles<T extends DiskFile>(files: T[], sort: FileSort): T[] {
  const byName = (a: T, b: T) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
  const compare: Record<FileSort, (a: T, b: T) => number> = {
    name: () => 0,
    size: (a, b) => b.sizeBytes - a.sizeBytes,
    length: (a, b) => (b.durationSeconds ?? 0) - (a.durationSeconds ?? 0),
    added: (a, b) => Date.parse(b.addedAt) - Date.parse(a.addedAt),
    // Part-watched first, then not started, then watched.
    unwatched: (a, b) => rank(a) - rank(b),
  };
  return [...files].sort((a, b) => compare[sort](a, b) || byName(a, b));
}
const rank = (f: DiskFile) => (f.watched ? 2 : f.positionSeconds > 0 ? 0 : 1);
