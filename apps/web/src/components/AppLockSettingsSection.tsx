// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { fetchPrivacyStatus } from "@/lib/privacyApi";
import { useOwnPasskeys } from "@/lib/profile";
import { qk } from "@/lib/queryKeys";
import {
  IDLE_CHOICES,
  readAutoLockPrefs,
  saveAutoLockPrefs,
  type AutoLockPrefs,
  type IdleMinutes,
} from "@/lib/autoLock";
import { SettingRow, SettingsSection, Switch } from "./SettingsSection";

function Keycap({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="rounded-md bg-foreground/10 px-2 py-0.5 font-sans text-xs font-medium text-foreground/80">
      {children}
    </kbd>
  );
}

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
    <SettingsSection title="App lock" description="Hide everything in a hurry, or lock when you walk away.">
      <SettingRow
        label="Panic key"
        hint={
          guarded
            ? "Stops playback and shows the Focus timer. Press it again for the lock screen."
            : "Signs you out until you set a privacy password or Touch ID (Personal › Privacy)."
        }
      >
        <Keycap>Esc</Keycap>
        <Keycap>Esc</Keycap>
      </SettingRow>

      <SettingRow htmlFor="lock-idle" label="Lock when idle" hint="A playing video counts as activity.">
        <select
          id="lock-idle"
          value={prefs.idleMinutes}
          disabled={!guarded}
          onChange={(event) => update({ ...prefs, idleMinutes: Number(event.target.value) as IdleMinutes })}
          className="w-44 rounded-md bg-foreground/10 px-3 py-1.5 text-sm outline-none transition-colors hover:bg-foreground/15 focus:ring-1 focus:ring-ring/60 disabled:opacity-40"
        >
          {IDLE_CHOICES.map((minutes) => (
            <option key={minutes} value={minutes}>
              {minutes === 0 ? "Never" : minutes === 1 ? "After 1 minute" : `After ${minutes} minutes`}
            </option>
          ))}
        </select>
      </SettingRow>

      <SettingRow htmlFor="lock-hidden" label="Lock when I switch away" hint="To another tab or app, or when the Mac sleeps.">
        <Switch
          id="lock-hidden"
          checked={prefs.lockWhenHidden}
          disabled={!guarded}
          onChange={(lockWhenHidden) => update({ ...prefs, lockWhenHidden })}
        />
      </SettingRow>

      <SettingRow htmlFor="lock-screensaver" label="Lock with the screensaver">
        <Switch
          id="lock-screensaver"
          checked={prefs.lockOnScreensaver}
          disabled={!guarded}
          onChange={(lockOnScreensaver) => update({ ...prefs, lockOnScreensaver })}
        />
      </SettingRow>
    </SettingsSection>
  );
}
