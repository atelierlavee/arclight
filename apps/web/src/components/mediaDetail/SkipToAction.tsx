// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useQueryClient } from "@tanstack/react-query";
import { FastForward } from "lucide-react";
import { setActionStart, type MarkerData } from "@/lib/markerApi";
import { qk } from "@/lib/queryKeys";
import { formatTimestamp } from "@/lib/scrubSprite";
import { useToast } from "@/lib/toast";
import { cn } from "@/lib/utils";

/**
 * How long, on a play from the very start, the pill stays up without the
 * controls: the moment it's wanted, like a streaming app's "Skip intro".
 */
export const SKIP_INTRO_SECONDS = 15;

/**
 * When the Skip to the action pill shows: never once you're past the point;
 * with the controls before it; and, on a play from the start, for its first
 * seconds even while the controls are hidden.
 */
export function skipToActionShown({
  start,
  currentTime,
  controls,
  startedAt,
}: {
  start: number;
  currentTime: number;
  controls: boolean;
  /** Where this play began, in seconds. */
  startedAt: number;
}): "hidden" | "with-controls" | "always" {
  if (!(currentTime < start)) return "hidden";
  if (startedAt < 1 && currentTime < SKIP_INTRO_SECONDS) return "always";
  return controls ? "with-controls" : "hidden";
}

/**
 * Skip to the action: a pill beside Best part, in the same style, that jumps
 * past the talking to where the action starts. Rendered by SeekStrip in its
 * row of jumps; gone once you're past the point, so Best part stands alone.
 */
export function SkipToAction({
  start,
  currentTime,
  controls,
  startedAt,
  onSkip,
}: {
  start: number;
  currentTime: number;
  /** Whether the player's controls are showing. */
  controls: boolean;
  startedAt: number;
  onSkip: () => void;
}) {
  const shown = skipToActionShown({ start, currentTime, controls, startedAt });
  // Not rendered at all once past it: no faded button to tab onto.
  if (!(currentTime < start)) return null;
  return (
    <button
      type="button"
      onClick={onSkip}
      aria-hidden={shown === "hidden" || undefined}
      tabIndex={shown === "hidden" ? -1 : undefined}
      title={`Skip to where the action starts, at ${formatTimestamp(start)}`}
      className={cn(
        "flex items-center gap-1 rounded-full bg-black/70 px-2.5 py-1 text-[11px] font-medium text-white ring-1 ring-white/20 backdrop-blur transition-[opacity,background-color] duration-300 hover:bg-black/85",
        shown === "hidden" ? "pointer-events-none opacity-0" : "pointer-events-auto opacity-100",
      )}
    >
      <FastForward className="size-3 text-sky-300" />
      Skip to the action · {formatTimestamp(start)}
    </button>
  );
}

/**
 * The More menu's "Action starts here" and its undo: saves a point by hand
 * for every profile, or clears it so the guess comes back.
 */
export function useActionPointActions(itemId: number) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  async function save(seconds: number | null) {
    try {
      const action = await setActionStart(itemId, seconds);
      queryClient.setQueryData<MarkerData>(qk.markers(itemId), (data) => data && { ...data, action });
      toast({
        title: seconds === null ? "Action start cleared" : "Action start saved",
        description: action ? `Skip to the action goes to ${formatTimestamp(action.start)}` : undefined,
        variant: "success",
      });
    } catch {
      toast({ title: "Could not save the action start", variant: "error" });
    }
  }
  return {
    setHere: (seconds: number) => void save(Math.floor(seconds)),
    clear: () => void save(null),
  };
}
