// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useSyncExternalStore } from "react";

/**
 * The app's disguise: on, the browser tab is called "Focus" with a timer
 * icon, the sign-in and lock screens look like that app, and the decoy
 * password (and the panic key) opens a working focus timer instead of the
 * library.
 *
 * Always on. It used to be a setting (and before that one disguise per kind
 * of app); the server still sends it on GET /api/auth/status, and a copy is
 * kept in this browser for public/disguise.js, but whatever either says, an
 * older "off" included, this app is Focus.
 */

export type DisguiseId = "none" | "focus";

const svg = (body: string) =>
  "data:image/svg+xml," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">${body}</svg>`);

/**
 * The one disguise: a focus timer. A plain, flat icon in the style of an
 * ordinary utility app, a timer face with a session most of the way round.
 */
export const FOCUS: { id: "focus"; name: string; icon: string } = {
  id: "focus",
  name: "Focus",
  icon: svg(
    '<circle cx="16" cy="17" r="12" fill="#fff1f2"/><path d="M16 5a12 12 0 1 1-10.4 18" fill="none" stroke="#f43f5e" stroke-width="3.5" stroke-linecap="round"/><path d="M16 11v6l4 2.5" fill="none" stroke="#881337" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/><rect x="13" y="1.5" width="6" height="3" rx="1.5" fill="#881337"/>',
  ),
};

export const REAL = { name: "Arc Light", icon: "/favicon.svg" };

export type Disguise = { id: DisguiseId; name: string; icon: string };

/** Read by public/disguise.js too: change both together. */
const STORAGE_KEY = "arclight:disguise";
const CHANGE_EVENT = "arclight:disguise-change";

const ON: Disguise = { ...FOCUS };

/** What the decoy and the panic key open when the disguise is off: the timer all the same. */
export const DEFAULT_COVER: Disguise = ON;

/**
 * "none" is off; anything else is the timer. An older build had a disguise
 * per kind of app (Notes, Calculator…) and custom names: any of those, from
 * the server or this browser's copy, reads as the timer, still disguised.
 */
export function disguiseFor(_id?: string): Disguise {
  return ON;
}

/** The disguise as GET /api/auth/status carries it. */
export type TabLook = { kind: string };

export function fromTabLook(_tab?: TabLook): Disguise {
  return ON;
}

let cached: Disguise | null = null;

export function readDisguise(): Disguise {
  return cached ?? ON;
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

/** Calls back whenever the disguise changes, here or in another tab. */
export function onDisguiseChange(onChange: () => void): () => void {
  return subscribe(onChange);
}

/** The current disguise, re-rendering when it changes. */
export function useDisguise(): Disguise {
  return useSyncExternalStore(subscribe, readDisguise, () => ON);
}
