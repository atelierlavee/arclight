// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { ArrowRight, Check } from "lucide-react";
import { daysLeft, questProgressLabel, useQuests } from "@/lib/questsApi";
import { thumbnailUrl } from "@/lib/mediaItemApi";
import { cn } from "@/lib/utils";
import { GRADIENT, Scene, SceneTitle } from "./Scenes";

/**
 * This week's three quests, as three big lines rather than cards: a number,
 * the quest in display type, a hairline that fills as you go, and — for the
 * ones a particular video would settle — one to try.
 */
export function Quests({ onOpenItem }: { onOpenItem: (id: number) => void }) {
  const { data, isPending } = useQuests();
  if (isPending || !data || data.quests.length === 0) return null;
  const left = daysLeft(data.ends);
  const done = data.quests.filter((quest) => quest.completedAt).length;

  return (
    <Scene id="quests" full={false}>
      <SceneTitle kicker="This week">
        Your <span className={GRADIENT}>quests.</span>
      </SceneTitle>
      <div className="space-y-10">
        <p className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm text-muted-foreground">
          <span className="font-semibold text-foreground">
            {done === data.quests.length ? "Week conquered." : `${done} of ${data.quests.length} done`}
          </span>
          {left && <span>{left}</span>}
          {data.weeksCleared > 0 && (
            <span>
              {data.weeksCleared} {data.weeksCleared === 1 ? "week" : "weeks"} cleared so far
            </span>
          )}
        </p>

        <ol className="divide-y divide-border/60">
          {data.quests.map((quest, index) => {
            const complete = Boolean(quest.completedAt);
            const share = Math.min(1, quest.progress / quest.goal);
            return (
              <li key={quest.id} className="grid grid-cols-[auto_1fr] gap-x-5 py-7 md:gap-x-10">
                <span
                  className={cn(
                    "pt-1 font-mono text-sm tabular-nums md:text-base",
                    complete ? "text-primary" : "text-muted-foreground/60",
                  )}
                >
                  {complete ? <Check className="size-5" aria-label="Done" /> : String(index + 1).padStart(2, "0")}
                </span>
                <div className="min-w-0 space-y-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
                    <h3
                      className={cn(
                        "text-3xl font-black tracking-tight md:text-5xl",
                        complete && "text-muted-foreground line-through decoration-primary decoration-4",
                      )}
                    >
                      {quest.title}
                    </h3>
                    <span className="text-sm tabular-nums text-muted-foreground">{questProgressLabel(quest)}</span>
                  </div>
                  <p className="text-base text-muted-foreground md:text-lg">{quest.description}</p>
                  <div
                    className="h-0.5 w-full overflow-hidden rounded-full bg-border"
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={quest.goal}
                    aria-valuenow={quest.progress}
                    aria-label={quest.title}
                  >
                    <div
                      className="h-full rounded-full bg-primary transition-[width] duration-700"
                      style={{ width: `${share * 100}%` }}
                    />
                  </div>
                  {quest.suggestion && (
                    <button
                      type="button"
                      onClick={() => onOpenItem(quest.suggestion!.id)}
                      className="group flex max-w-full items-center gap-3 pt-1 text-left text-sm"
                    >
                      <img
                        src={thumbnailUrl(quest.suggestion, "small")}
                        alt=""
                        className="aspect-video w-20 shrink-0 rounded object-cover"
                      />
                      <span className="min-w-0">
                        <span className="block text-xs uppercase tracking-wider text-muted-foreground">Try</span>
                        <span className="sensitive block truncate font-medium group-hover:text-primary">
                          {quest.suggestion.title}
                        </span>
                      </span>
                      <ArrowRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      </div>
    </Scene>
  );
}
