// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useState } from "react";
import { pkey } from "@/lib/profileStorage";

/**
 * When this profile last opened a page, read once per visit; the visit
 * itself then becomes the new "last". Browser storage, so it is per device —
 * a convenience for the "new" marks, nothing depends on it. `key` must be
 * listed in PROFILE_LOCAL_KEYS so it is kept per profile.
 */
export function useLastSeen(key: string): number | null {
  const [lastSeen] = useState<number | null>(() => {
    try {
      const raw = localStorage.getItem(pkey(key));
      const value = raw === null ? NaN : Number(raw);
      return Number.isFinite(value) ? value : null;
    } catch {
      return null;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(pkey(key), String(Date.now()));
    } catch {
      // Private window or blocked storage: no "new" marks next time, that's all.
    }
  }, [key]);
  return lastSeen;
}
