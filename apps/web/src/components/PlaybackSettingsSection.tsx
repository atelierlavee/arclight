// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { type PlaybackSwitch, usePlaybackSwitch, writePlaybackSwitch } from "@/lib/playerPrefs";
import { SettingRow, SettingsSection, Switch } from "./SettingsSection";

/**
 * The player's own switches, kept together in one block. Each is stored on
 * this device with the other player preferences (lib/playerPrefs.ts), so a
 * new one is a row in the list below.
 */
const ROWS: { name: PlaybackSwitch; label: string; hint: string }[] = [
  {
    name: "evenVolume",
    label: "Even volume",
    hint: "Plays every video at about the same loudness, once its sound has been read.",
  },
  {
    name: "pauseDetails",
    label: "Show details when paused",
    hint: "After a few seconds paused, the title, muses and description show over the video. Never in discreet mode.",
  },
  {
    name: "headphonesGuard",
    label: "Pause when headphones disconnect",
    hint: "Pauses and mutes whatever is playing when the sound would move to the speakers.",
  },
  {
    name: "startAtAction",
    label: "Start at the action",
    hint: "A video played from the start begins where the action does, when that's known. Resume and chapter jumps still win.",
  },
  {
    name: "sharpen",
    label: "Sharpen low-res videos",
    hint: "Makes videos up to 720p look crisper when they're shown larger than they are. The file isn't changed. Uses more battery.",
  },
];

export function PlaybackSettingsSection() {
  return (
    <SettingsSection title="Playback" description="How videos play on this device.">
      {ROWS.map((row) => (
        <PlaybackSwitchRow key={row.name} {...row} />
      ))}
    </SettingsSection>
  );
}

function PlaybackSwitchRow({ name, label, hint }: { name: PlaybackSwitch; label: string; hint: string }) {
  const on = usePlaybackSwitch(name);
  const id = `playback-${name}`;
  return (
    <SettingRow label={label} hint={hint} htmlFor={id}>
      <Switch id={id} checked={on} onChange={(next) => writePlaybackSwitch(name, next)} />
    </SettingRow>
  );
}
