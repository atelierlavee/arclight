// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useSyncExternalStore } from "react";

/**
 * The app's disguise: what the browser tab is called and the icon beside it,
 * what the sign-in and lock screens look like, and which working app the
 * decoy password (and the panic key) opens instead of the library.
 *
 * One setting for the account, kept on the server (library/disguise.ts) and
 * read from GET /api/auth/status, which every screen asks for, signed in or
 * not, so it holds on every device. A copy is kept in this browser so
 * public/disguise.js can put it on the tab before the app has loaded, and
 * nothing flashes the real name first.
 */

export type DisguiseId = "none" | "notes" | "photos" | "calculator" | "recipes" | "weather" | "custom";

const svg = (body: string) =>
  "data:image/svg+xml," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">${body}</svg>`);

/** Plain, flat icons in the style of an ordinary utility app. */
export const DISGUISES: { id: Exclude<DisguiseId, "none" | "custom">; name: string; icon: string }[] = [
  {
    id: "notes",
    name: "Notes",
    icon: svg(
      '<rect x="6" y="3" width="20" height="26" rx="3" fill="#facc15"/><path d="M10 11h12M10 16h12M10 21h8" stroke="#713f12" stroke-width="2" stroke-linecap="round"/>',
    ),
  },
  {
    id: "photos",
    name: "Photos",
    icon: svg(
      '<rect x="3" y="6" width="26" height="20" rx="3" fill="#38bdf8"/><circle cx="11" cy="13" r="2.5" fill="#f0f9ff"/><path d="M5 24l7-7 5 5 4-4 6 6z" fill="#0c4a6e"/>',
    ),
  },
  {
    id: "calculator",
    name: "Calculator",
    icon: svg(
      '<rect x="6" y="3" width="20" height="26" rx="3" fill="#52525b"/><rect x="9" y="6" width="14" height="6" rx="1" fill="#d4d4d8"/><g fill="#f97316"><circle cx="11" cy="17" r="1.6"/><circle cx="16" cy="17" r="1.6"/><circle cx="21" cy="17" r="1.6"/><circle cx="11" cy="23" r="1.6"/><circle cx="16" cy="23" r="1.6"/><circle cx="21" cy="23" r="1.6"/></g>',
    ),
  },
  {
    id: "recipes",
    name: "Recipes",
    icon: svg(
      '<circle cx="16" cy="17" r="11" fill="#fb923c"/><circle cx="16" cy="17" r="6" fill="#fff7ed"/><path d="M16 3v6" stroke="#9a3412" stroke-width="2.5" stroke-linecap="round"/>',
    ),
  },
  {
    id: "weather",
    name: "Weather",
    icon: svg(
      '<circle cx="12" cy="12" r="6" fill="#fbbf24"/><path d="M10 26h13a5 5 0 0 0 0-10 7 7 0 0 0-13 2 4 4 0 0 0 0 8z" fill="#e0f2fe"/>',
    ),
  },
];

/** The custom name's icon: a blank document, belonging to nothing in particular. */
const CUSTOM_ICON = svg('<rect x="7" y="3" width="18" height="26" rx="3" fill="#a1a1aa"/><path d="M11 10h10M11 15h10M11 20h6" stroke="#f4f4f5" stroke-width="2" stroke-linecap="round"/>');

export const REAL = { name: "Arc Light", icon: "/favicon.svg" };

export type Disguise = { id: DisguiseId; name: string; icon: string };

/** Read by public/disguise.js too: change both together. */
const STORAGE_KEY = "arclight:disguise";
const CHANGE_EVENT = "arclight:disguise-change";

const NONE: Disguise = { id: "none", ...REAL };

/** What the decoy and the panic key open when no disguise is chosen: a notebook. */
export const DEFAULT_COVER: Disguise = { id: "notes", name: DISGUISES[0].name, icon: DISGUISES[0].icon };

/** The custom name, trimmed and bounded; an empty one falls back to "Notes". */
export function customName(raw: string): string {
  return raw.trim().slice(0, 40) || "Notes";
}

export function disguiseFor(id: DisguiseId, custom = ""): Disguise {
  if (id === "none") return NONE;
  if (id === "custom") return { id, name: customName(custom), icon: CUSTOM_ICON };
  const preset = DISGUISES.find((entry) => entry.id === id);
  return preset ? { id, name: preset.name, icon: preset.icon } : NONE;
}

/** The disguise as GET /api/auth/status carries it. */
export type TabLook = { kind: DisguiseId; name?: string };

export function fromTabLook(tab: TabLook | undefined): Disguise {
  return tab ? disguiseFor(tab.kind, tab.name ?? "") : NONE;
}

let cached: Disguise | null = null;

export function readDisguise(): Disguise {
  if (cached) return cached;
  try {
    const parsed = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "null") as Partial<Disguise> | null;
    cached =
      parsed && typeof parsed.name === "string" && typeof parsed.icon === "string" && typeof parsed.id === "string"
        ? { id: parsed.id as DisguiseId, name: parsed.name, icon: parsed.icon }
        : NONE;
  } catch {
    cached = NONE;
  }
  return cached;
}

/**
 * Takes the server's disguise as this browser's: remembered for the next
 * page load, and put on the tab. Called whenever the auth status arrives.
 */
export function syncDisguise(next: Disguise): void {
  const current = readDisguise();
  const same = current.id === next.id && current.name === next.name;
  cached = next;
  try {
    if (next.id === "none") window.localStorage.removeItem(STORAGE_KEY);
    else window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Without storage it still applies to this tab until it closes.
  }
  applyToTab(next);
  if (!same) window.dispatchEvent(new Event(CHANGE_EVENT));
}

/** Saves a new disguise for the account (owner only), then takes it here at once. */
export async function saveDisguise(next: Disguise): Promise<void> {
  const res = await fetch("/api/disguise", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind: next.id, customName: next.id === "custom" ? next.name : "" }),
  });
  if (!res.ok) throw new Error(`Could not save the disguise: ${res.status}`);
  syncDisguise(next);
}

/** Names the tab and sets its icon. */
export function applyToTab(disguise: Disguise = readDisguise()): void {
  const shown = disguise;
  document.title = shown.name;
  const icon = document.querySelector<HTMLLinkElement>("link[rel='icon']");
  if (icon) {
    icon.setAttribute("href", shown.icon);
    icon.setAttribute("type", "image/svg+xml");
  }
}

let installed = false;

/** Follows another tab learning a new disguise. Called once at start-up (main.tsx). */
export function installTabDisguise(): void {
  if (installed) return;
  installed = true;
  window.addEventListener("storage", (event) => {
    if (event.key !== STORAGE_KEY) return;
    cached = null;
    applyToTab();
    window.dispatchEvent(new Event(CHANGE_EVENT));
  });
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => window.removeEventListener(CHANGE_EVENT, onChange);
}

/** The current disguise, re-rendering when it changes. */
export function useDisguise(): Disguise {
  return useSyncExternalStore(subscribe, readDisguise, () => NONE);
}
