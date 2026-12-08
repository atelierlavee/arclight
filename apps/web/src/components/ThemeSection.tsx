// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { Monitor, Moon, Sun } from "lucide-react";
import { THEME_MODES, useAppearance, type ThemeMode } from "@/lib/appearance";
import { cn } from "@/lib/utils";
import { SettingsSection } from "./SettingsSection";

const ICONS: Record<ThemeMode, typeof Sun> = { dark: Moon, light: Sun, system: Monitor };

/**
 * Dark, light, or the device's own setting. Per profile, like the accent, and
 * applied as you pick it. Artwork overlays stay dark in both themes: they
 * shade the picture, not the page.
 */
export function ThemeSection() {
  const { theme, set } = useAppearance();
  return (
    <SettingsSection
      title="Theme"
      description="Dark or light pages. Match system follows your device, switching when it does."
    >
      <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Theme">
        {THEME_MODES.map((option) => {
          const Icon = ICONS[option.value];
          const active = option.value === theme;
          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => set({ theme: option.value })}
              className={cn(
                "flex flex-col items-center gap-2 rounded-lg border px-3 py-4 text-sm font-medium transition-colors",
                active
                  ? "border-primary bg-primary/10 text-foreground"
                  : "border-border text-muted-foreground hover:bg-secondary hover:text-foreground",
              )}
            >
              <Icon className="size-5" aria-hidden />
              {option.label}
            </button>
          );
        })}
      </div>
    </SettingsSection>
  );
}
