// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { Check } from "lucide-react";
import { resolveTheme, useAppearance } from "@/lib/appearance";
import { cn } from "@/lib/utils";
import { SettingsSection } from "./SettingsSection";

/** A few starting points around the wheel; the slider reaches every other hue. */
const PRESETS: { label: string; hue: number | null }[] = [
  { label: "Monochrome", hue: null },
  { label: "Rose", hue: 350 },
  { label: "Red", hue: 25 },
  { label: "Amber", hue: 70 },
  { label: "Lime", hue: 130 },
  { label: "Teal", hue: 185 },
  { label: "Blue", hue: 250 },
  { label: "Violet", hue: 295 },
];

/** The colour the stylesheet derives for --primary (index.css, [data-accent]), for the swatches. */
const swatch = (hue: number, light = false) =>
  light ? `oklch(0.55 0.2 ${hue})` : `oklch(0.75 0.18 ${hue})`;

/**
 * The accent: the one colour in an otherwise monochrome app — buttons, the
 * active tab, counts, the bar under a chosen category. Per profile, applied
 * as you pick it, and saved like the rest of the appearance settings.
 */
export function AccentColorSection() {
  const { accentHue, theme, set } = useAppearance();
  const light = resolveTheme(theme) === "light";
  return (
    <SettingsSection
      title="Accent colour"
      description="The one colour in the app: buttons, highlights, counts and the active page. Monochrome keeps everything black and white."
    >
      <div className="flex flex-wrap gap-3" role="radiogroup" aria-label="Accent colour">
        {PRESETS.map((preset) => {
          const active = preset.hue === accentHue;
          return (
            <button
              key={preset.label}
              type="button"
              role="radio"
              aria-checked={active}
              aria-label={preset.label}
              title={preset.label}
              onClick={() => set({ accentHue: preset.hue })}
              className={cn(
                "relative flex size-10 items-center justify-center rounded-full ring-offset-2 ring-offset-background transition-transform hover:scale-110",
                active ? "ring-2 ring-foreground" : "ring-1 ring-border",
              )}
              style={{
                background:
                  preset.hue === null ? "linear-gradient(135deg, oklch(0.98 0 0) 50%, oklch(0.2 0 0) 50%)" : swatch(preset.hue, light),
              }}
            >
              {active && (
                <Check
                  className={cn("size-4 drop-shadow", preset.hue === null ? "text-primary-foreground mix-blend-difference" : light ? "text-white" : "text-black/80")}
                />
              )}
            </button>
          );
        })}
      </div>

      <label className="block space-y-2">
        <span className="flex items-center justify-between text-xs text-muted-foreground">
          <span>Any colour</span>
          <span className="tabular-nums">{accentHue === null ? "Monochrome" : `${accentHue}°`}</span>
        </span>
        <input
          type="range"
          min={0}
          max={359}
          step={1}
          value={accentHue ?? 0}
          onChange={(event) => set({ accentHue: Number(event.target.value) })}
          aria-label="Accent hue"
          className="h-3 w-full cursor-pointer appearance-none rounded-full [&::-moz-range-thumb]:size-5 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-white [&::-moz-range-thumb]:bg-transparent [&::-webkit-slider-thumb]:size-5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-white [&::-webkit-slider-thumb]:shadow"
          style={{
            background: `linear-gradient(to right, ${[0, 45, 90, 135, 180, 225, 270, 315, 359].map((hue) => swatch(hue, light)).join(", ")})`,
          }}
        />
      </label>

      {/* What it looks like on the things it colours. */}
      <div className="flex flex-wrap items-center gap-4 rounded-lg bg-secondary/40 px-4 py-3">
        <span className="rounded-full bg-primary px-4 py-1.5 text-sm font-semibold text-primary-foreground">Play</span>
        <span className="text-sm font-black text-primary">312 scenes</span>
        <span className="relative pb-1.5 text-sm font-bold">
          Active
          <span className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-primary" />
        </span>
      </div>
    </SettingsSection>
  );
}
