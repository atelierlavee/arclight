// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ScreensaverSection } from "./ScreensaverSection";

const set = vi.fn();
const settings = {
  screensaver: true,
  screensaverMinutes: 5,
  screensaverSeconds: 8,
  screensaverSource: "all",
  screensaverClock: true,
};
vi.mock("@/lib/appearance", () => ({ useAppearance: () => ({ ...settings, set }) }));

afterEach(() => {
  cleanup();
  set.mockReset();
  settings.screensaver = true;
});

describe("screensaver settings", () => {
  it("saves each choice under its own key", () => {
    render(<ScreensaverSection />);
    fireEvent.click(screen.getByLabelText("Show a screensaver when idle"));
    expect(set).toHaveBeenLastCalledWith({ screensaver: false });
    fireEvent.change(screen.getByLabelText("Start after"), { target: { value: "15" } });
    expect(set).toHaveBeenLastCalledWith({ screensaverMinutes: 15 });
    fireEvent.change(screen.getByLabelText("Each poster"), { target: { value: "20" } });
    expect(set).toHaveBeenLastCalledWith({ screensaverSeconds: 20 });
    fireEvent.change(screen.getByLabelText("Show"), { target: { value: "favourites" } });
    expect(set).toHaveBeenLastCalledWith({ screensaverSource: "favourites" });
    fireEvent.click(screen.getByLabelText("Show the time and date"));
    expect(set).toHaveBeenLastCalledWith({ screensaverClock: false });
  });

  it("offers Favourites but no separate Top rated", () => {
    render(<ScreensaverSection />);
    const options = Array.from((screen.getByLabelText("Show") as HTMLSelectElement).options).map((o) => o.text);
    expect(options).toEqual(["Everything", "Favourites", "Unwatched"]);
  });

  it("greys out everything but the switch while it's off", () => {
    settings.screensaver = false;
    render(<ScreensaverSection />);
    expect(screen.getByLabelText("Show a screensaver when idle")).toBeEnabled();
    for (const label of ["Start after", "Each poster", "Show", "Show the time and date"]) {
      expect(screen.getByLabelText(label)).toBeDisabled();
    }
    expect(screen.getByRole("button", { name: "Preview" })).toBeDisabled();
  });
});
