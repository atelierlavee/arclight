// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useNavigate } from "@tanstack/react-router";
import { cn } from "@/lib/utils";

export type ChannelsView = "channels" | "wall" | "moments";

/**
 * Channels, the wall or moments: three ways of leaning back, one place to find them.
 *
 * Switching replaces the history entry rather than adding one, so Esc and
 * the close buttons still leave the page instead of flipping between views.
 * The channel being watched stays in the URL, so coming back from the wall
 * tunes in to the same one.
 */
export function ChannelsViewSwitch({ view, className }: { view: ChannelsView; className?: string }) {
  const navigate = useNavigate();
  const options = [
    { key: "channels", label: "Channels" },
    { key: "wall", label: "Wall" },
    { key: "moments", label: "Moments" },
  ] as const;
  return (
    <div
      role="group"
      aria-label="View"
      className={cn("pointer-events-auto flex rounded-full bg-black/60 p-0.5 backdrop-blur", className)}
    >
      {options.map(({ key, label }) => (
        <button
          key={key}
          type="button"
          aria-pressed={view === key}
          onClick={() =>
            void navigate({
              to: "/channels",
              search: (prev) => ({ c: prev.c, view: key === "channels" ? undefined : key }),
              replace: true,
            })
          }
          className={cn(
            "rounded-full px-3 py-1 text-xs font-semibold transition-colors",
            view === key ? "bg-white text-black" : "text-white/70 hover:text-white",
          )}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
