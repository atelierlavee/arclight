// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useRef } from "react";
import { pkey } from "./profileStorage";
import { onDesktopSleep } from "./desktopBridge";
import { FOCUS, applyToTab, readDisguise } from "./disguise";

/**
 * Locking the app without being asked: the panic key and auto-lock.
 *
 * Both lock through the lock-on-open screen (components/AppOpenGate.tsx), so
 * they need a privacy password or a passkey to lock behind. Without one the
 * panic key signs out instead, and auto-lock has nothing to do.
 *
 * The settings are this browser's, per profile: how long an unattended
 * laptop may stay open is a fact about the device as much as the person.
 */

export const IDLE_CHOICES = [0, 1, 5, 15, 30] as const;
export type IdleMinutes = (typeof IDLE_CHOICES)[number];
export type AutoLockPrefs = {
  idleMinutes: IdleMinutes;
  lockWhenHidden: boolean;
  /** Lock when the screensaver starts, so waking it asks for the password. */
  lockOnScreensaver: boolean;
};

const PREFS_KEY = "media-server:auto-lock";
const DEFAULTS: AutoLockPrefs = { idleMinutes: 0, lockWhenHidden: false, lockOnScreensaver: false };
const PREFS_EVENT = "arc:auto-lock-prefs";

/** Two presses of Escape this close together are the panic key. */
export const PANIC_WINDOW_MS = 600;
export const PANIC_SHORTCUT = "Esc twice";

export function readAutoLockPrefs(): AutoLockPrefs {
  try {
    const raw = JSON.parse(window.localStorage.getItem(pkey(PREFS_KEY)) ?? "null") as Partial<AutoLockPrefs> | null;
    const idle = IDLE_CHOICES.includes(raw?.idleMinutes as IdleMinutes) ? (raw!.idleMinutes as IdleMinutes) : 0;
    return {
      idleMinutes: idle,
      lockWhenHidden: raw?.lockWhenHidden === true,
      lockOnScreensaver: raw?.lockOnScreensaver === true,
    };
  } catch {
    return DEFAULTS;
  }
}

export function saveAutoLockPrefs(prefs: AutoLockPrefs): void {
  try {
    window.localStorage.setItem(pkey(PREFS_KEY), JSON.stringify(prefs));
  } catch {
    // Storage blocked: the setting lasts until the page is reloaded.
  }
  window.dispatchEvent(new Event(PREFS_EVENT));
}

/**
 * The screensaver's half of "lock when the screensaver starts". It cannot
 * lock by itself — the lock lives in components/AppOpenGate.tsx — so it asks
 * with these two events, and the gate ignores them when there is no password
 * or passkey to lock behind.
 *
 * Locking happens in two steps so the screensaver can keep showing: when it
 * starts, the unlock is dropped here and on the server (a reload, or another
 * request, already finds the app locked); when it is woken, the lock screen
 * goes up instead of the library.
 */
export const SCREENSAVER_LOCKING_EVENT = "arc:screensaver-locking";
export const LOCK_NOW_EVENT = "arc:lock-now";

/** Sent by the screensaver as it starts, when it is set to lock. */
export function announceScreensaverLocking(): void {
  window.dispatchEvent(new Event(SCREENSAVER_LOCKING_EVENT));
}

/** Puts the lock screen up now (not the cover app: this is not a panic). */
export function requestLockNow(): void {
  window.dispatchEvent(new Event(LOCK_NOW_EVENT));
}

/** Whether anything is playing: watching a scene is not being away. */
function somethingPlaying(): boolean {
  return Array.from(document.querySelectorAll("video")).some((video) => !video.paused && !video.ended);
}

/** Stops every video and sound on the page at once, before anything else happens. */
export function pauseEverything(): void {
  for (const media of Array.from(document.querySelectorAll<HTMLMediaElement>("video, audio"))) media.pause();
}

/**
 * Calls `onPanic` on the panic key, and `onIdle` when the auto-lock settings
 * say the app has been left alone. Only while `active` (unlocked).
 */
export function useLockTriggers({
  active,
  onPanic,
  onIdle,
}: {
  active: boolean;
  onPanic: () => void;
  onIdle: () => void;
}): void {
  const handlers = useRef({ onPanic, onIdle });
  useEffect(() => {
    handlers.current = { onPanic, onIdle };
  });

  // The panic key. In the capture phase, so a dialog that swallows Escape
  // (they close on it) can't stop the second press from counting.
  useEffect(() => {
    if (!active) return;
    let last = 0;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.repeat) return;
      const now = Date.now();
      if (now - last <= PANIC_WINDOW_MS) {
        last = 0;
        handlers.current.onPanic();
      } else {
        last = now;
      }
    }
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [active]);

  // Auto-lock: after a while untouched, and optionally when the tab is hidden.
  useEffect(() => {
    if (!active) return;
    let prefs = readAutoLockPrefs();
    let lastActivity = Date.now();
    const touch = () => {
      lastActivity = Date.now();
    };
    const onPrefs = () => {
      prefs = readAutoLockPrefs();
      touch();
    };
    const onVisibility = () => {
      if (document.hidden && prefs.lockWhenHidden) handlers.current.onIdle();
      else touch();
    };
    const timer = window.setInterval(() => {
      if (somethingPlaying()) touch();
      if (prefs.idleMinutes > 0 && Date.now() - lastActivity >= prefs.idleMinutes * 60_000) {
        handlers.current.onIdle();
      }
    }, 5_000);
    const events = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart", "scroll"] as const;
    for (const name of events) window.addEventListener(name, touch, { passive: true, capture: true });
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener(PREFS_EVENT, onPrefs);
    return () => {
      window.clearInterval(timer);
      for (const name of events) window.removeEventListener(name, touch, { capture: true });
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener(PREFS_EVENT, onPrefs);
    };
  }, [active]);

  // The Mac app: the lid closing, the Mac going to sleep or its screen
  // locking (desktop/src/main.ts). Nothing should still be playing when it
  // wakes, so that always pauses, locked or not. It is also one more way of
  // switching away, so it locks when "Lock when I switch away" is on, the
  // same way the idle timer does.
  useEffect(
    () =>
      onDesktopSleep(() => {
        pauseEverything();
        if (active && readAutoLockPrefs().lockWhenHidden) handlers.current.onIdle();
      }),
    [active],
  );
}

// The disguise's own name and icon: a locked tab, or the decoy, says the
// timer app it opens, whether or not the disguise is switched on.
const NEUTRAL_TITLE = FOCUS.name;
const NEUTRAL_ICON = FOCUS.icon;

/**
 * While `on`, the tab wears the disguise: "Focus", with its timer icon
 * (lib/disguise.ts). What it was comes back after.
 */
export function useNeutralTab(on: boolean, look?: { name: string; icon: string }): void {
  const lookName = look?.name;
  const lookIcon = look?.icon;
  useEffect(() => {
    if (!on) return;
    const disguise = readDisguise();
    // A look given by the caller wins: the Mac app's Arc Light mode.
    const neutralTitle = lookName ?? (disguise.id === "none" ? NEUTRAL_TITLE : disguise.name);
    const neutralIcon = lookIcon ?? (disguise.id === "none" ? NEUTRAL_ICON : disguise.icon);
    const icon = document.querySelector<HTMLLinkElement>("link[rel='icon']");
    document.title = neutralTitle;
    if (icon) {
      icon.setAttribute("href", neutralIcon);
      icon.setAttribute("type", "image/svg+xml");
    }
    // Pages set their own titles as they render; hold this one while locked.
    const observer = new MutationObserver(() => {
      if (document.title !== neutralTitle) document.title = neutralTitle;
    });
    const titleEl = document.querySelector("title");
    if (titleEl) observer.observe(titleEl, { childList: true, characterData: true, subtree: true });
    return () => {
      observer.disconnect();
      // Back to whatever the disguise says now.
      applyToTab();
    };
  }, [on, lookName, lookIcon]);
}
