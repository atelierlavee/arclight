// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Lock } from "lucide-react";
import { fetchPrivacyStatus } from "@/lib/privacyApi";
import { useOwnPasskeys } from "@/lib/profile";
import { qk } from "@/lib/queryKeys";
import {
  IDLE_CHOICES,
  PANIC_SHORTCUT,
  readAutoLockPrefs,
  saveAutoLockPrefs,
  type AutoLockPrefs,
  type IdleMinutes,
} from "@/lib/autoLock";
import { SettingsSection, settingsInputClass } from "./SettingsSection";

/**
 * The panic key and auto-lock. Both lock behind the privacy password or
 * Touch ID, so until one is set they say so instead of pretending to work.
 * Saved in this browser, per profile.
 */
export function AppLockSettingsSection() {
  const privacy = useQuery({ queryKey: qk.privacy, queryFn: fetchPrivacyStatus });
  const passkeys = useOwnPasskeys();
  const guarded = Boolean(privacy.data?.hasPassword) || (passkeys.data?.length ?? 0) > 0;
  const [prefs, setPrefs] = useState<AutoLockPrefs>(readAutoLockPrefs);

  const update = (next: AutoLockPrefs) => {
    setPrefs(next);
    saveAutoLockPrefs(next);
  };

  return (
    <SettingsSection
      title="App lock"
      description={`Press ${PANIC_SHORTCUT} from any page to hide Arc Light at once: playback stops and the disguise's app takes over the screen (a notebook when the disguise is off). Hold its icon, top left, for three seconds to get to the lock screen. Idle and tab-switch locks go straight to the lock screen.`}
    >
      {!guarded && (
        <p className="flex items-start gap-2 rounded-lg border border-amber-500/25 bg-amber-500/5 px-3 py-2.5 text-[13px] text-amber-300/90">
          <Lock className="mt-0.5 size-4 shrink-0" />
          Set a privacy password or Touch ID (Personal, under Privacy) to lock behind. Until then, {PANIC_SHORTCUT} signs
          you out instead, and auto-lock is off.
        </p>
      )}

      <label className="block space-y-1.5">
        <span className="text-xs font-medium">Lock after no activity</span>
        <select
          value={prefs.idleMinutes}
          disabled={!guarded}
          onChange={(event) => update({ ...prefs, idleMinutes: Number(event.target.value) as IdleMinutes })}
          className={`${settingsInputClass} max-w-56`}
        >
          {IDLE_CHOICES.map((minutes) => (
            <option key={minutes} value={minutes}>
              {minutes === 0 ? "Never" : minutes === 1 ? "1 minute" : `${minutes} minutes`}
            </option>
          ))}
        </select>
        <span className="block text-xs text-muted-foreground">A video playing counts as activity.</span>
      </label>

      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={prefs.lockWhenHidden}
          disabled={!guarded}
          onChange={(event) => update({ ...prefs, lockWhenHidden: event.target.checked })}
        />
        Lock as soon as I switch to another tab or app
      </label>

      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={prefs.lockOnScreensaver}
          disabled={!guarded}
          onChange={(event) => update({ ...prefs, lockOnScreensaver: event.target.checked })}
        />
        Lock when the screensaver starts
      </label>
    </SettingsSection>
  );
}
