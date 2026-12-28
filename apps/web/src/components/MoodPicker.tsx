// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Settings2 } from "lucide-react";
import { fetchMoods } from "@/lib/tasteApi";
import { qk } from "@/lib/queryKeys";
import { useChooseMood } from "@/lib/useMood";
import { cn } from "@/lib/utils";
import { MoodEditor } from "./MoodEditor";

const pill = (active: boolean) =>
  cn(
    "shrink-0 whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
    active ? "bg-foreground text-background" : "bg-secondary/70 text-muted-foreground hover:text-foreground",
  );

/**
 * Tonight's mood for the taste engine (lib/tasteApi.ts): one row of pills,
 * Any mood and then each mood, with the one on drawn solid like the picture
 * presets. It scrolls sideways on a phone. The last pill opens the editor.
 *
 * Renders nothing until the moods have loaded, and nothing for a profile
 * with none to show (the decoy).
 */
export function MoodPicker({ className }: { className?: string }) {
  const { data } = useQuery({ queryKey: qk.taste.moods, queryFn: fetchMoods });
  const choose = useChooseMood();
  const [editing, setEditing] = useState(false);
  if (!data || (data.moods.length === 0 && !data.active)) {
    // A profile that deleted every mood can still make one.
    return data && data.moods.length === 0 ? (
      <div className={className}>
        <button type="button" className={pill(false)} onClick={() => setEditing(true)}>
          Edit moods
        </button>
        {editing && <MoodEditor onClose={() => setEditing(false)} />}
      </div>
    ) : null;
  }

  // While a choice is on its way, show it as made.
  const activeId = choose.isPending ? choose.variables : (data.active?.id ?? null);
  return (
    <div
      role="group"
      aria-label="Tonight's mood"
      className={cn(
        "-mx-1 flex gap-1.5 overflow-x-auto px-1 py-0.5 [scrollbar-width:none] md:flex-wrap md:overflow-visible",
        className,
      )}
    >
      <button
        type="button"
        aria-pressed={activeId === null}
        className={pill(activeId === null)}
        onClick={() => activeId !== null && choose.mutate(null)}
      >
        Any mood
      </button>
      {data.moods.map((mood) => (
        <button
          key={mood.id}
          type="button"
          aria-pressed={activeId === mood.id}
          className={pill(activeId === mood.id)}
          onClick={() => activeId !== mood.id && choose.mutate(mood.id)}
        >
          {mood.name}
        </button>
      ))}
      <button
        type="button"
        className={cn(pill(false), "inline-flex items-center gap-1")}
        onClick={() => setEditing(true)}
      >
        <Settings2 className="size-3" />
        Edit moods
      </button>
      {editing && <MoodEditor onClose={() => setEditing(false)} />}
    </div>
  );
}
