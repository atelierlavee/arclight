// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { readPlaybackSwitch } from "@/lib/playerPrefs";
import { PlaybackSettingsSection } from "./PlaybackSettingsSection";

afterEach(() => localStorage.clear());

describe("PlaybackSettingsSection", () => {
  it("has the player's switches, on to start with except Start at the action", () => {
    render(<PlaybackSettingsSection />);
    for (const name of ["Even volume", "Show details when paused", "Pause when headphones disconnect"]) {
      expect(screen.getByRole("switch", { name })).toHaveAttribute("aria-checked", "true");
    }
    expect(screen.getByRole("switch", { name: "Start at the action" })).toHaveAttribute("aria-checked", "false");
  });

  it("stores Start at the action turned on", () => {
    render(<PlaybackSettingsSection />);
    fireEvent.click(screen.getByRole("switch", { name: "Start at the action" }));
    expect(screen.getByRole("switch", { name: "Start at the action" })).toHaveAttribute("aria-checked", "true");
    expect(readPlaybackSwitch("startAtAction")).toBe(true);
  });

  it("stores a switch turned off", () => {
    render(<PlaybackSettingsSection />);
    fireEvent.click(screen.getByRole("switch", { name: "Show details when paused" }));
    expect(screen.getByRole("switch", { name: "Show details when paused" })).toHaveAttribute("aria-checked", "false");
    expect(readPlaybackSwitch("pauseDetails")).toBe(false);
    expect(readPlaybackSwitch("evenVolume")).toBe(true);
  });
});
