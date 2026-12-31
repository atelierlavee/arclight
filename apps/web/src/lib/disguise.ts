// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect } from "react";

/**
 * The app's disguise: "Focus", a working focus timer (components/cover).
 *
 * It is up only while the timer is on screen: after the panic key, or signed
 * in with the decoy password. Then the browser tab is called Focus too, with
 * a timer icon. The rest of the time, sign-in and lock screens included, the
 * app and its tab are Arc Light.
 */

export type Disguise = { id: "focus"; name: string; icon: string };

/** A plain, flat timer, in the style of an ordinary utility app. The tab's is the same drawing, public/focus.svg. */
export const FOCUS: Disguise = { id: "focus", name: "Focus", icon: "/focus.svg" };

export const REAL = { name: "Arc Light", icon: "/favicon.svg" };

/**
 * Set while the timer is up, so a reload opens as Focus from the first
 * moment. Read by public/disguise.js too: change both together.
 */
const COVERED_TAB_KEY = "arclight:tab-covered";

function applyToTab(look: { name: string; icon: string }): void {
  document.title = look.name;
  const icon = document.querySelector<HTMLLinkElement>("link[rel='icon']");
  if (icon) {
    icon.setAttribute("href", look.icon);
    icon.setAttribute("type", "image/svg+xml");
  }
}

/** The tab is Focus for as long as the timer is up, and Arc Light after. */
export function useCoverTab(): void {
  useEffect(() => {
    applyToTab(FOCUS);
    try {
      window.localStorage.setItem(COVERED_TAB_KEY, "1");
    } catch {
      // Without storage a reload shows the real name until the timer is back.
    }
    return () => {
      try {
        window.localStorage.removeItem(COVERED_TAB_KEY);
      } catch {
        // Nothing stored to clear.
      }
      applyToTab(REAL);
    };
  }, []);
}

/**
 * The tab is Arc Light, once `on`: it is known that no timer is coming up.
 * For a tab that opened as Focus because another one was covered.
 */
export function useRealTab(on = true): void {
  useEffect(() => {
    if (on) applyToTab(REAL);
  }, [on]);
}
