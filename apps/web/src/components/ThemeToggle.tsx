// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { Contrast } from "lucide-react";
import { resolveTheme, useAppearance } from "@/lib/appearance";

/**
 * Dark ↔ light from the top bar. Flips what's on screen now, so from "Match
 * system" it pins the opposite of the device's current theme; Settings > Look
 * is where to go back to following the device.
 */
export function ThemeToggle() {
  const { theme, set } = useAppearance();
  const light = resolveTheme(theme) === "light";
  const label = light ? "Switch to dark" : "Switch to light";
  return (
    <button
      type="button"
      onClick={() => set({ theme: light ? "dark" : "light" })}
      aria-label={label}
      title={label}
      className="flex size-9 items-center justify-center rounded-full bg-secondary text-muted-foreground ring-1 ring-border transition-colors hover:bg-accent hover:text-foreground"
    >
      {/* One half-filled circle for both: it turns over as the theme does. */}
      <Contrast
        className="size-4 transition-transform duration-300"
        style={{ transform: light ? "rotate(180deg)" : undefined }}
      />
    </button>
  );
}
