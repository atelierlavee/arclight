// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { Moon, Sun } from "lucide-react";
import { HOME_OPENINGS, useAppearance, type HomeOpening } from "@/lib/appearance";
import { cn } from "@/lib/utils";
import { SettingsSection } from "./SettingsSection";

/**
 * How the home page opens, chosen for each theme on its own: a shelf of
 * poster tiles, or one big banner. Per profile, like the theme itself.
 */
export function HomeOpeningSection() {
  const { homeOpeningLight, homeOpeningDark, set } = useAppearance();
  const rows = [
    { key: "homeOpeningLight", label: "Light theme", icon: Sun, value: homeOpeningLight },
    { key: "homeOpeningDark", label: "Dark theme", icon: Moon, value: homeOpeningDark },
  ] as const;

  return (
    <SettingsSection
      title="Home opening"
      description="What sits at the top of the home page, for each theme. Tiles show tonight's feature beside four posters; Banner fills the top with one video."
    >
      <div className="space-y-3">
        {rows.map(({ key, label, icon: Icon, value }) => (
          <div key={key} className="flex flex-wrap items-center justify-between gap-3">
            <span className="flex items-center gap-2 text-sm font-medium">
              <Icon className="size-4 text-muted-foreground" aria-hidden />
              {label}
            </span>
            <div role="radiogroup" aria-label={`Home opening in the ${label.toLowerCase()}`} className="flex gap-2">
              {HOME_OPENINGS.map((option) => {
                const active = option.value === value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    title={option.hint}
                    onClick={() => set({ [key]: option.value as HomeOpening })}
                    className={cn(
                      "rounded-lg border px-4 py-2 text-sm font-medium transition-colors",
                      active
                        ? "border-primary bg-primary/10 text-foreground"
                        : "border-border text-muted-foreground hover:bg-secondary hover:text-foreground",
                    )}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </SettingsSection>
  );
}
