// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { qk } from "./queryKeys";

/** A folder on disk with its totals, rolled up from everything under it; see api/disk.ts. */
export type DiskFolder = {
  name: string;
  /** Relative to its scan folder, "/"-separated; "" for the scan folder itself. */
  path: string;
  files: number;
  bytes: number;
  watched: number;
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
};

export async function fetchDiskTree(): Promise<{ roots: DiskRoot[] }> {
  const res = await fetch("/api/disk/tree");
  if (!res.ok) throw new Error(`Failed to load folders: ${res.status}`);
  return res.json();
}

export async function fetchDiskFiles(root: number, path: string): Promise<{ files: DiskFile[] }> {
  const params = new URLSearchParams({ root: String(root), path });
  const res = await fetch(`/api/disk/files?${params}`);
  if (!res.ok) throw new Error(`Failed to load files: ${res.status}`);
  return res.json();
}

export function useDiskTree() {
  return useQuery({ queryKey: qk.disk.tree, queryFn: fetchDiskTree, staleTime: 60_000 });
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
