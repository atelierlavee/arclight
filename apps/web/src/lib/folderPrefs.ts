// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useSyncExternalStore } from "react";
import { pkey } from "./profileStorage";

/**
 * What the Folders page remembers per person: the folders pinned to the
 * front. Kept in this browser (and backed up with the rest of its choices;
 * see browserState.ts), keyed by scan folder and path.
 */

export type FolderRef = { root: number; path: string; name: string };

const PINNED_KEY = "folders-pinned";
const CHANGE_EVENT = "media-server:folder-prefs-changed";

const sameFolder = (a: FolderRef, b: { root: number; path: string }) => a.root === b.root && a.path === b.path;

function read(key: string): FolderRef[] {
  try {
    const value = JSON.parse(localStorage.getItem(pkey(key)) ?? "[]") as unknown;
    if (!Array.isArray(value)) return [];
    return value.filter(
      (entry): entry is FolderRef =>
        typeof entry === "object" &&
        entry !== null &&
        typeof (entry as FolderRef).root === "number" &&
        typeof (entry as FolderRef).path === "string" &&
        typeof (entry as FolderRef).name === "string",
    );
  } catch {
    return [];
  }
}

function write(key: string, refs: FolderRef[]): void {
  try {
    localStorage.setItem(pkey(key), JSON.stringify(refs));
  } catch {
    // Private browsing: just not remembered.
  }
  cache.delete(pkey(key));
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function togglePinnedFolder(ref: FolderRef): void {
  const pins = read(PINNED_KEY);
  write(PINNED_KEY, pins.some((p) => sameFolder(p, ref)) ? pins.filter((p) => !sameFolder(p, ref)) : [...pins, ref]);
}

// useSyncExternalStore needs the same array back until something changes.
const cache = new Map<string, FolderRef[]>();
// Keyed by the profile's own key, so switching profile never shows another's.
function snapshot(key: string): FolderRef[] {
  let value = cache.get(pkey(key));
  if (!value) cache.set(pkey(key), (value = read(key)));
  return value;
}
function subscribe(onChange: () => void): () => void {
  const handler = () => {
    cache.clear();
    onChange();
  };
  window.addEventListener(CHANGE_EVENT, handler);
  window.addEventListener("storage", handler);
  return () => {
    window.removeEventListener(CHANGE_EVENT, handler);
    window.removeEventListener("storage", handler);
  };
}

export function usePinnedFolders(): FolderRef[] {
  return useSyncExternalStore(subscribe, () => snapshot(PINNED_KEY));
}
