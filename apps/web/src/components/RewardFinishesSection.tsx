// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, Lock } from "lucide-react";
import { chooseFinish, finishSwatch, isProgress, useProgress } from "@/lib/progressApi";
import { qk } from "@/lib/queryKeys";
import { cn } from "@/lib/utils";
import { SettingsSection } from "./SettingsSection";

/**
 * Accent finishes earned in ranks and seasons. A finish replaces the accent
 * colour while it's worn; locked ones are shown with the level that opens
 * them, so there's something to climb towards. Hidden for a decoy session,
 * which has no progress at all.
 */
export function RewardFinishesSection() {
  const { data } = useProgress();
  const queryClient = useQueryClient();
  const wear = useMutation({
    mutationFn: chooseFinish,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: qk.progress }),
  });
  if (!isProgress(data)) return null;
  const finishes = data.rewards.filter((r) => r.kind === "finish").sort((a, b) => a.level - b.level);

  return (
    <SettingsSection
      title="Finishes"
      description="Accent colours earned by reaching season levels. A finish you wear replaces the accent colour above."
    >
      <div className="flex flex-wrap gap-3" role="radiogroup" aria-label="Finish">
        <button
          type="button"
          role="radio"
          aria-checked={data.finish === null}
          onClick={() => wear.mutate(null)}
          className={cn(
            "flex h-10 items-center rounded-full px-4 text-sm ring-offset-2 ring-offset-background",
            data.finish === null ? "ring-2 ring-foreground" : "ring-1 ring-border",
          )}
        >
          None
        </button>
        {finishes.map((finish) => {
          const unlocked = !!finish.unlockedAt;
          const active = data.finish === finish.id;
          return (
            <button
              key={finish.id}
              type="button"
              role="radio"
              aria-checked={active}
              aria-label={unlocked ? finish.name : `${finish.name}, unlocks at level ${finish.level}`}
              title={unlocked ? finish.name : `${finish.name}: unlocks at season level ${finish.level}`}
              disabled={!unlocked || wear.isPending}
              onClick={() => wear.mutate(finish.id)}
              className={cn(
                "relative flex size-10 items-center justify-center rounded-full ring-offset-2 ring-offset-background transition-transform enabled:hover:scale-110 disabled:cursor-not-allowed",
                active ? "ring-2 ring-foreground" : "ring-1 ring-border",
                !unlocked && "opacity-40",
              )}
              style={{ background: finishSwatch(finish.id) }}
            >
              {!unlocked ? <Lock className="size-4 text-white drop-shadow" /> : active ? <Check className="size-4 text-black/80" /> : null}
            </button>
          );
        })}
      </div>
    </SettingsSection>
  );
}
