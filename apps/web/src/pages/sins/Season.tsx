// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Check, Crown, Flame, Lock } from "lucide-react";
import { useAppearance } from "@/lib/appearance";
import { thumbnailUrl } from "@/lib/mediaItemApi";
import {
  chooseFinish,
  finishSwatch,
  levelFraction,
  rankFraction,
  type Progress,
  type Reward,
} from "@/lib/progressApi";
import { qk } from "@/lib/queryKeys";
import { daysLeft as questDaysLeft, questProgressLabel, useQuests } from "@/lib/questsApi";
import { cn } from "@/lib/utils";
import { GRADIENT, Scene, SceneTitle } from "../stats/Scenes";

/**
 * The game half of Sins, in the page's chapter style: who you are (rank) and
 * how far into the season you've climbed, what's left to do this week and
 * this season, and the seasons behind you. The numbers come from the server
 * (library/sin.ts); these only lay them out.
 */

const number = (n: number) => n.toLocaleString();

function daysUntil(end: string): number {
  return Math.max(0, Math.ceil((new Date(end).getTime() - Date.now()) / (24 * 60 * 60 * 1000)));
}

const Em = ({ children }: { children: React.ReactNode }) => (
  <span className="font-semibold tabular-nums text-foreground">{children}</span>
);

// --- The opening: your rank, and the season's track -------------------------

export function Opening({ progress }: { progress: Progress }) {
  const { discreet } = useAppearance();
  const { season, rank } = progress;
  const left = daysUntil(season.end);
  const kicker =
    season.number >= 1
      ? `Season ${season.number}: ${season.name} · ${left} ${left === 1 ? "day" : "days"} left`
      : "This season";

  return (
    <Scene id="rank" kicker={kicker}>
      <p className="text-2xl font-bold tracking-tight text-muted-foreground md:text-3xl">You are</p>
      <h1 className="mt-2 break-words text-[clamp(4rem,12vw,12rem)] font-black leading-[0.82] tracking-tighter">
        <span className={GRADIENT}>{discreet ? `Rank ${rank.index + 1}` : rank.name}.</span>
      </h1>
      <p className="mt-8 max-w-2xl text-xl leading-relaxed text-muted-foreground md:text-2xl">
        <Em>{number(progress.sin)}</Em> sin, all time.{" "}
        {rank.next ? (
          discreet ? (
            <>
              <Em>{number(Math.max(0, rank.next.min - progress.sin))}</Em> more to the next rank.
            </>
          ) : (
            <>
              <Em>{number(Math.max(0, rank.next.min - progress.sin))}</Em> more and you're{" "}
              <Em>{rank.next.name}</Em>.
            </>
          )
        ) : (
          "The last rank there is. Nothing left to become."
        )}
        {progress.flair && !discreet && <> Worn: {progress.flair}.</>}
      </p>
      <Line fraction={rankFraction(progress)} label="Rank progress" className="mt-6 max-w-xl" />

      <SeasonTrack progress={progress} />
    </Scene>
  );
}

/** A hairline that fills in the brand gradient. */
function Line({ fraction, label, className }: { fraction: number; label: string; className?: string }) {
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(fraction * 100)}
      className={cn("h-0.5 overflow-hidden rounded-full bg-foreground/10", className)}
    >
      <div
        className="h-full rounded-full bg-gradient-to-r from-[#ff2d95] to-[#b026ff] transition-[width] duration-700"
        style={{ width: `${Math.min(1, fraction) * 100}%` }}
      />
    </div>
  );
}

/**
 * The season as one long track, level 1 to the top: filled as far as you've
 * climbed, with every reward pinned at the level that opens it. A finish
 * you've earned is worn (or taken off) by clicking it on the track.
 */
function SeasonTrack({ progress }: { progress: Progress }) {
  const queryClient = useQueryClient();
  const wear = useMutation({
    mutationFn: chooseFinish,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: qk.progress }),
  });
  const { season } = progress;
  const span = Math.max(1, season.maxLevel - 1);
  const at = (level: number) => (level - 1) / span;
  const here = Math.min(1, (season.level - 1 + (season.level >= season.maxLevel ? 0 : levelFraction(progress))) / span);
  const rewards = [...progress.rewards].sort((a, b) => a.level - b.level);
  const labelled = new Set([1, ...Array.from({ length: Math.floor(season.maxLevel / 5) }, (_, i) => (i + 1) * 5)]);

  return (
    <div className="mt-24">
      <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.25em] text-muted-foreground">This season</p>
          <h2 className="mt-2 text-6xl font-black tabular-nums tracking-tighter md:text-7xl">
            Level {season.level}{" "}
            <span className="ml-1 text-3xl text-muted-foreground md:text-4xl">of {season.maxLevel}</span>
          </h2>
        </div>
        <p className="text-right text-muted-foreground md:text-lg">
          <Em>{number(season.sin)}</Em> sin this season
          <br />
          {season.level >= season.maxLevel ? (
            "The top. Nothing left to climb but the next one."
          ) : (
            <>
              <Em>{number(season.perLevel - season.levelSin)}</Em> more to level {season.level + 1}
            </>
          )}
        </p>
      </div>

      <div className="mt-10">
        {/* The rewards, pinned above the track at their levels. */}
        <div className="relative h-12 md:h-[4.5rem]">
          {rewards.map((reward) => (
          <RewardPin
            key={reward.id}
            reward={reward}
            position={at(reward.level)}
            worn={progress.finish === reward.id}
            disabled={wear.isPending}
            onWear={() => wear.mutate(progress.finish === reward.id ? null : reward.id)}
          />
          ))}
        </div>
        <div
          role="progressbar"
          aria-label={`Level ${season.level} of ${season.maxLevel}`}
          aria-valuemin={1}
          aria-valuemax={season.maxLevel}
          aria-valuenow={season.level}
          className="relative h-1 rounded-full bg-foreground/10"
        >
          <div
            className="h-full rounded-full bg-gradient-to-r from-[#ff2d95] to-[#b026ff] transition-[width] duration-1000"
            style={{ width: `${here * 100}%` }}
          />
          {/* You, on the track. */}
          <span
            aria-hidden
            className="absolute top-1/2 size-4 -translate-x-1/2 -translate-y-1/2 rounded-full bg-foreground shadow-[0_0_0_6px_rgba(255,45,149,0.25),0_0_24px_rgba(255,45,149,0.8)]"
            style={{ left: `${here * 100}%` }}
          />
        </div>
        {/* Every level a tick; every fifth a number. */}
        <div aria-hidden className="relative mt-2 h-6">
          {Array.from({ length: season.maxLevel }, (_, i) => i + 1).map((level) => (
            <span
              key={level}
              className="absolute top-0 flex -translate-x-1/2 flex-col items-center"
              style={{ left: `${at(level) * 100}%` }}
            >
              <span className={cn("h-1.5 w-px", level <= season.level ? "bg-foreground/50" : "bg-foreground/15")} />
              {labelled.has(level) && (
                <span className="mt-1 text-[10px] tabular-nums text-muted-foreground">{level}</span>
              )}
            </span>
          ))}
        </div>
      </div>

      {/* On a phone the names don't fit on the track: listed beneath instead. */}
      <ol className="mt-8 space-y-3 md:hidden">
        {rewards.map((reward) => (
          <li key={reward.id} className={cn("flex items-center gap-3", !reward.unlockedAt && "opacity-50")}>
            <RewardDot reward={reward} worn={progress.finish === reward.id} />
            <span className="min-w-0 flex-1">
              <span className="block font-semibold">{reward.name}</span>
              <span className="block truncate text-xs text-muted-foreground">
                {reward.unlockedAt ? reward.description : `Level ${reward.level}`}
              </span>
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function RewardDot({ reward, worn }: { reward: Reward; worn: boolean }) {
  const unlocked = !!reward.unlockedAt;
  const swatch = finishSwatch(reward.id);
  return (
    <span
      className={cn(
        "grid size-8 shrink-0 place-items-center rounded-full bg-background ring-1 ring-foreground/20 transition-transform",
        worn && "ring-2 ring-foreground ring-offset-2 ring-offset-background",
      )}
      style={swatch ? { background: swatch } : undefined}
    >
      {!unlocked ? (
        <Lock className="size-3.5 text-white drop-shadow" />
      ) : worn ? (
        <Check className="size-4 text-black/80" />
      ) : reward.kind === "ring" ? (
        <Flame className="size-4 text-primary" />
      ) : reward.kind === "flair" ? (
        <Crown className="size-4 text-primary" />
      ) : null}
    </span>
  );
}

function RewardPin({
  reward,
  position,
  worn,
  disabled,
  onWear,
}: {
  reward: Reward;
  position: number;
  worn: boolean;
  disabled: boolean;
  onWear: () => void;
}) {
  const unlocked = !!reward.unlockedAt;
  const wearable = unlocked && reward.kind === "finish";
  // Names at either end are pinned to that end, so they don't run off the page.
  const align = position < 0.08 ? "left-0" : position > 0.92 ? "right-0" : "left-1/2 -translate-x-1/2";
  const tip = unlocked
    ? `${reward.name}: ${reward.description}${wearable ? (worn ? " Click to take it off." : " Click to wear it.") : ""}`
    : `${reward.name}: opens at season level ${reward.level}`;
  return (
    <div
      className={cn("absolute bottom-0 -translate-x-1/2", !unlocked && "opacity-45")}
      style={{ left: `${position * 100}%` }}
    >
      <div className="relative flex flex-col items-center">
        <span
          className={cn(
            "absolute bottom-full mb-2 hidden whitespace-nowrap text-xs font-semibold md:block",
            align,
            worn && "brand-word",
          )}
        >
          {reward.name}
        </span>
        <button
          type="button"
          title={tip}
          aria-label={tip}
          disabled={!wearable || disabled}
          onClick={onWear}
          className="rounded-full enabled:hover:scale-110 disabled:cursor-default"
        >
          <RewardDot reward={reward} worn={worn} />
        </button>
        <span aria-hidden className="h-3 w-px bg-foreground/20" />
      </div>
    </div>
  );
}

// --- What's left: this week's quests and this season's trials ---------------

type GoalView = {
  id: string;
  title: string;
  description: string;
  progressLabel: string;
  fraction: number;
  done: boolean;
  suggestion?: { id: number; title: string; thumbnailFile: string | null } | null;
};

export function Goals({ progress, onOpenItem }: { progress: Progress; onOpenItem: (id: number) => void }) {
  const { data: week } = useQuests();
  const quests: GoalView[] = (week?.quests ?? []).map((quest) => ({
    id: quest.id,
    title: quest.title,
    description: quest.description,
    progressLabel: questProgressLabel(quest),
    fraction: quest.progress / quest.goal,
    done: Boolean(quest.completedAt),
    suggestion: quest.suggestion,
  }));
  const trials: GoalView[] = progress.challenges.map((challenge) => ({
    id: challenge.id,
    title: challenge.title,
    description: challenge.description,
    progressLabel: `${challenge.progress} of ${challenge.goal}`,
    fraction: challenge.progress / challenge.goal,
    done: challenge.done,
  }));
  const questsDone = quests.filter((q) => q.done).length;
  const trialsDone = trials.filter((t) => t.done).length;
  const weekLeft = week ? questDaysLeft(week.ends) : null;
  const seasonLeft = daysUntil(progress.season.end);

  return (
    <Scene id="quests" full={false} kicker="Unfinished business">
      <SceneTitle>
        What's left to <span className={GRADIENT}>give in to.</span>
      </SceneTitle>
      <div className="grid gap-x-16 gap-y-20 xl:grid-cols-2">
        {quests.length > 0 && (
          <GoalColumn
            title="This week"
            meta={[
              questsDone === quests.length ? "Week conquered" : `${questsDone} of ${quests.length} done`,
              weekLeft,
              "100 sin each, 100 more for all three",
            ]}
            goals={quests}
            onOpenItem={onOpenItem}
          />
        )}
        <GoalColumn
          title="This season"
          meta={[
            `${trialsDone} of ${trials.length} conquered`,
            `${seasonLeft} ${seasonLeft === 1 ? "day" : "days"} left`,
            "500 sin each",
          ]}
          goals={trials}
          onOpenItem={onOpenItem}
        />
      </div>
    </Scene>
  );
}

function GoalColumn({
  title,
  meta,
  goals,
  onOpenItem,
}: {
  title: string;
  meta: (string | null)[];
  goals: GoalView[];
  onOpenItem: (id: number) => void;
}) {
  return (
    <section aria-label={title}>
      <h3 className="text-3xl font-black tracking-tight">{title}</h3>
      <p className="mt-2 text-sm text-muted-foreground">
        {meta.filter(Boolean).map((part, i) => (
          <span key={i}>
            {i > 0 && <span className="mx-2 text-[#ff2d95]">·</span>}
            {part}
          </span>
        ))}
      </p>
      <ol className="mt-6">
        {goals.map((goal, index) => (
          <li key={goal.id} className="grid grid-cols-[2rem_1fr] gap-x-4 border-t border-foreground/10 py-6">
            <span
              className={cn(
                "pt-1.5 font-mono text-sm tabular-nums",
                goal.done ? "text-[#ff2d95]" : "text-muted-foreground/60",
              )}
            >
              {goal.done ? <Check className="size-5" aria-label="Done" /> : String(index + 1).padStart(2, "0")}
            </span>
            <div className="min-w-0 space-y-2.5">
              <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
                <h4
                  className={cn(
                    "text-2xl font-black tracking-tight md:text-3xl",
                    goal.done && "text-muted-foreground line-through decoration-[#ff2d95] decoration-[3px]",
                  )}
                >
                  {goal.title}
                </h4>
                <span className="text-sm tabular-nums text-muted-foreground">{goal.progressLabel}</span>
              </div>
              <p className="text-muted-foreground">{goal.description}</p>
              <Line fraction={goal.fraction} label={goal.title} />
              {goal.suggestion && !goal.done && (
                <button
                  type="button"
                  onClick={() => onOpenItem(goal.suggestion!.id)}
                  className="group flex max-w-full items-center gap-3 pt-1 text-left text-sm"
                >
                  <img
                    src={thumbnailUrl(goal.suggestion, "small")}
                    alt=""
                    className="aspect-video w-20 shrink-0 rounded object-cover"
                  />
                  <span className="min-w-0">
                    <span className="block text-[11px] uppercase tracking-wider text-muted-foreground">Try</span>
                    <span className="sensitive block truncate font-medium group-hover:text-[#ff5fa8]">
                      {goal.suggestion.title}
                    </span>
                  </span>
                  <ArrowRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
                </button>
              )}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

// --- The seasons behind you, and the rules ---------------------------------

const RULES: [string, string][] = [
  ["Each minute you watch", "1 sin, up to 120 a day"],
  ["Finishing a video", "20 sin"],
  ["A performer or studio you've never watched", "30 sin"],
  ["A weekly quest", "100 sin, plus 100 for all three"],
  ["A season trial", "500 sin"],
  ["A trophy", "150 bronze · 300 silver · 600 gold"],
  ["Following someone", "10 sin, up to 5 a week"],
  ["Rating, tier-ranking or a note", "5 sin, up to 50 a day"],
  ["A fire mark", "2 sin, up to 40 a day"],
];

export function Seasons({ progress }: { progress: Progress }) {
  const { season } = progress;
  const rows = [
    { key: season.key, number: season.number, name: season.name, level: season.level, now: true },
    ...progress.history.map((past) => ({ ...past, now: false })),
  ];

  return (
    <Scene id="seasons" full={false} kicker="Every season you've survived">
      <SceneTitle>
        Your <span className={GRADIENT}>seasons.</span>
      </SceneTitle>
      <ol>
        {rows.map((row) => (
          <li
            key={row.key}
            className="grid grid-cols-[4.5rem_minmax(0,1fr)_auto] items-baseline gap-x-6 border-t border-foreground/10 py-6 md:grid-cols-[7rem_minmax(0,1fr)_auto]"
          >
            <span className="text-4xl font-black tabular-nums tracking-tighter text-foreground/20 md:text-6xl">
              {row.number >= 1 ? `S${row.number}` : "—"}
            </span>
            <span className="min-w-0">
              <span className={cn("block truncate text-3xl font-black tracking-tight md:text-5xl", row.now && GRADIENT)}>
                {row.name}
              </span>
              {row.now && (
                <span className="mt-1 block text-[11px] font-semibold uppercase tracking-[0.25em] text-muted-foreground">
                  Now · ends {new Date(season.end).toLocaleDateString(undefined, { day: "numeric", month: "long" })}
                </span>
              )}
            </span>
            <span className="text-right text-xl font-bold tabular-nums md:text-2xl">
              Level {row.level}
            </span>
          </li>
        ))}
      </ol>

      <div className="mt-28 grid gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)] lg:gap-16">
        <div>
          <h3 className="text-3xl font-black tracking-tight md:text-4xl">How sin is earned</h3>
          <p className="mt-4 max-w-md text-muted-foreground">
            Every sin counts twice: towards your rank, which never falls, and towards this season's level, which
            starts again each quarter. Videos in the Vault earn nothing.
          </p>
        </div>
        <dl>
          {RULES.map(([what, worth]) => (
            <div key={what} className="flex items-baseline justify-between gap-6 border-t border-foreground/10 py-4">
              <dt className="text-lg">{what}</dt>
              <dd className="text-right tabular-nums text-muted-foreground">{worth}</dd>
            </div>
          ))}
        </dl>
      </div>
    </Scene>
  );
}
