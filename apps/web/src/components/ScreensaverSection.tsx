// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useAppearance } from "@/lib/appearance";
import { SCREENSAVER_SOURCES, startScreensaver, type ScreensaverSource } from "@/lib/screensaver";
import { SettingsSection, settingsInputClass } from "./SettingsSection";

const MINUTE_CHOICES = [1, 2, 5, 10, 15, 30, 60];
const SECOND_CHOICES = [5, 8, 12, 20, 30];

/**
 * The idle screensaver (components/Screensaver.tsx). Its settings existed
 * all along but had no controls, so it always ran on the defaults. Per
 * profile, like the rest of Appearance, and applied as you change them.
 */
export function ScreensaverSection() {
  const { screensaver, screensaverMinutes, screensaverSeconds, screensaverSource, screensaverClock, set } =
    useAppearance();
  // A value saved before these choices existed still shows as selected.
  const minutes = MINUTE_CHOICES.includes(screensaverMinutes)
    ? MINUTE_CHOICES
    : [...MINUTE_CHOICES, screensaverMinutes].sort((a, b) => a - b);
  const seconds = SECOND_CHOICES.includes(screensaverSeconds)
    ? SECOND_CHOICES
    : [...SECOND_CHOICES, screensaverSeconds].sort((a, b) => a - b);

  return (
    <SettingsSection
      title="Screensaver"
      description="Left alone, the screen drifts through your posters. Enter opens the one on screen. While a disguise is on, only the clock shows."
    >
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={screensaver} onChange={(event) => set({ screensaver: event.target.checked })} />
        Show a screensaver when idle
      </label>

      <div className="grid gap-4 sm:grid-cols-3">
        <label className="block space-y-1.5">
          <span className="text-xs font-medium">Start after</span>
          <select
            value={screensaverMinutes}
            disabled={!screensaver}
            onChange={(event) => set({ screensaverMinutes: Number(event.target.value) })}
            className={settingsInputClass}
          >
            {minutes.map((value) => (
              <option key={value} value={value}>
                {value === 1 ? "1 minute" : `${value} minutes`}
              </option>
            ))}
          </select>
        </label>

        <label className="block space-y-1.5">
          <span className="text-xs font-medium">Each poster</span>
          <select
            value={screensaverSeconds}
            disabled={!screensaver}
            onChange={(event) => set({ screensaverSeconds: Number(event.target.value) })}
            className={settingsInputClass}
          >
            {seconds.map((value) => (
              <option key={value} value={value}>
                {value} seconds
              </option>
            ))}
          </select>
        </label>

        <label className="block space-y-1.5">
          <span className="text-xs font-medium">Show</span>
          <select
            value={screensaverSource}
            disabled={!screensaver}
            onChange={(event) => set({ screensaverSource: event.target.value as ScreensaverSource })}
            className={settingsInputClass}
          >
            {SCREENSAVER_SOURCES.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={screensaverClock}
          disabled={!screensaver}
          onChange={(event) => set({ screensaverClock: event.target.checked })}
        />
        Show the time and date
      </label>

      <button
        type="button"
        onClick={startScreensaver}
        disabled={!screensaver}
        className="rounded-md bg-secondary px-3 py-2 text-sm font-medium hover:bg-accent disabled:opacity-50"
      >
        Preview
      </button>
    </SettingsSection>
  );
}
