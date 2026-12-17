// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { MoonStar } from "lucide-react";
import { NIGHT_SHIFT_MODES, setNightShiftMode, useNightShiftMode } from "@/lib/nightShift";
import { cn } from "@/lib/utils";
import { SettingsSection } from "./SettingsSection";

/**
 * When night shift takes over: after midnight (the default), always, or
 * never. Per profile and applied as you pick it.
 */
export function NightShiftSection() {
  const mode = useNightShiftMode();
  return (
    <SettingsSection
      title="Night shift"
      description="A darker, redder look with bolder lines and the most intense picks first on Home. Dark theme only, and never under a disguise."
    >
      <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Night shift">
        {NIGHT_SHIFT_MODES.map((option) => {
          const active = option.value === mode;
          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => setNightShiftMode(option.value)}
              className={cn(
                "flex flex-col items-center gap-1.5 rounded-lg border px-3 py-4 text-sm font-medium transition-colors",
                active
                  ? "border-primary bg-primary/10 text-foreground"
                  : "border-border text-muted-foreground hover:bg-secondary hover:text-foreground",
              )}
            >
              {option.value === "auto" && <MoonStar className="size-5" aria-hidden />}
              {option.label}
              <span className="text-center text-xs font-normal text-muted-foreground">{option.hint}</span>
            </button>
          );
        })}
      </div>
    </SettingsSection>
  );
}
