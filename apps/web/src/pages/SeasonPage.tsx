// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { Check, Flame, Lock } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { PageBody } from "@/components/PageBody";
import { YouTabs } from "@/components/YouTabs";
import { useAppearance } from "@/lib/appearance";
import { finishSwatch, isProgress, levelFraction, rankFraction, useProgress, type Progress, type Reward } from "@/lib/progressApi";
import { cn } from "@/lib/utils";

/**
 * Ranks and seasons, in full: where you stand for good (rank), where you are
 * this season (level), what's left to conquer, what you can still unlock,
 * and the seasons behind you. The numbers come from the server
 * (library/sin.ts); this page only lays them out.
 */
export function SeasonPage() {
  return (
    <AppShell title="Season" actions={<YouTabs />}>
      <PageBody className="space-y-16 pb-24">
        <SeasonView />
      </PageBody>
    </AppShell>
  );
}

const number = (n: number) => n.toLocaleString();

function SeasonView() {
  const { data, isLoading, isError } = useProgress();
  const { discreet } = useAppearance();

  if (isLoading) return <div role="status" aria-label="Loading season" className="h-64 animate-pulse rounded-xl bg-muted" />;
  if (isError) return <p role="alert" className="text-sm text-destructive">Couldn't load your season. Try again in a moment.</p>;
  // A decoy session: nothing here, as if nobody had ever played.
  if (!isProgress(data)) return <p className="py-24 text-center text-muted-foreground">Nothing here yet.</p>;

  return (
    <>
      <Header progress={data} discreet={discreet} />
      <Challenges progress={data} />
      <Rewards rewards={data.rewards} level={data.season.level} />
      <Hall progress={data} />
      <HowItWorks />
    </>
  );
}

function daysLeft(end: string): number {
  return Math.max(0, Math.ceil((new Date(end).getTime() - Date.now()) / (24 * 60 * 60 * 1000)));
}

function Header({ progress, discreet }: { progress: Progress; discreet: boolean }) {
  const { season, rank } = progress;
  const left = daysLeft(season.end);
  return (
    <header className="grid gap-10 pt-6 md:grid-cols-[1.3fr_1fr] md:pt-12">
      <div className="space-y-5">
        <p className="text-xs font-semibold uppercase tracking-[0.3em] text-primary">
          {season.number >= 1 ? `Season ${season.number}: ${season.name}` : "This season"}
        </p>
        <h1 className="text-6xl font-black leading-[0.9] tracking-tighter md:text-8xl">Level {season.level}</h1>
        <p className="max-w-md text-muted-foreground">
          {season.level >= season.maxLevel
            ? "The top of the season. Nothing left to climb but the next one."
            : `${number(season.perLevel - season.levelSin)} more sin to level ${season.level + 1}. ${left} ${left === 1 ? "day" : "days"} before it all resets.`}
        </p>
        <Bar fraction={levelFraction(progress)} label={`Level ${season.level} progress`} />
        <p className="text-xs text-muted-foreground tabular-nums">
          {number(season.sin)} sin this season · level {season.level} of {season.maxLevel}
        </p>
      </div>

      <div className="space-y-4 rounded-2xl border border-border bg-card/40 p-6">
        <p className="text-xs font-semibold uppercase tracking-[0.3em] text-muted-foreground">Your rank</p>
        <p className="flex items-center gap-3 text-4xl font-black tracking-tight">
          <Flame className="size-8 text-primary" aria-hidden />
          {discreet ? `Rank ${rank.index + 1}` : rank.name}
        </p>
        <Bar fraction={rankFraction(progress)} label="Rank progress" />
        <p className="text-sm text-muted-foreground">
          {rank.next
            ? discreet
              ? `${number(rank.next.min - progress.sin)} more sin to the next rank.`
              : `${number(Math.max(0, rank.next.min - progress.sin))} more sin to become ${rank.next.name}.`
            : "The last rank there is. Nothing left to become."}
        </p>
        <p className="text-xs text-muted-foreground tabular-nums">
          {number(progress.sin)} sin, all time{progress.flair && !discreet ? ` · ${progress.flair}` : ""}
        </p>
      </div>
    </header>
  );
}

function Bar({ fraction, label }: { fraction: number; label: string }) {
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(fraction * 100)}
      className="h-2 overflow-hidden rounded-full bg-secondary"
    >
      <div className="h-full rounded-full bg-primary transition-[width] duration-700" style={{ width: `${fraction * 100}%` }} />
    </div>
  );
}

function Challenges({ progress }: { progress: Progress }) {
  const done = progress.challenges.filter((c) => c.done).length;
  return (
    <section aria-labelledby="season-challenges" className="space-y-5">
      <div className="flex items-baseline justify-between gap-4">
        <h2 id="season-challenges" className="text-2xl font-bold tracking-tight">
          This season's trials
        </h2>
        <span className="text-sm text-muted-foreground tabular-nums">
          {done} of {progress.challenges.length} conquered
        </span>
      </div>
      <ul className="grid gap-3 md:grid-cols-2">
        {progress.challenges.map((challenge) => (
          <li
            key={challenge.id}
            className={cn("space-y-3 rounded-xl border border-border p-4", challenge.done && "border-primary/50 bg-primary/5")}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="font-semibold">{challenge.title}</p>
                <p className="text-sm text-muted-foreground">{challenge.description}</p>
              </div>
              {challenge.done ? (
                <Check className="size-5 shrink-0 text-primary" aria-label="Done" />
              ) : (
                <span className="shrink-0 text-xs text-muted-foreground">+500 sin</span>
              )}
            </div>
            <Bar fraction={challenge.progress / challenge.goal} label={`${challenge.title} progress`} />
            <p className="text-xs text-muted-foreground tabular-nums">
              {challenge.progress} of {challenge.goal}
              {challenge.unit === "minutes" ? " minutes" : ""}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Rewards({ rewards, level }: { rewards: Reward[]; level: number }) {
  const sorted = [...rewards].sort((a, b) => a.level - b.level || a.name.localeCompare(b.name));
  return (
    <section aria-labelledby="season-rewards" className="space-y-5">
      <div className="space-y-1">
        <h2 id="season-rewards" className="text-2xl font-bold tracking-tight">
          What you can unlock
        </h2>
        <p className="text-sm text-muted-foreground">
          Reach a level in any season and its reward is yours for good. Finishes are worn from Settings → Appearance.
        </p>
      </div>
      <ol className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {sorted.map((reward) => {
          const unlocked = !!reward.unlockedAt;
          return (
            <li
              key={reward.id}
              className={cn("flex items-center gap-3 rounded-xl border border-border p-4", !unlocked && "opacity-60")}
            >
              <span
                aria-hidden
                className="flex size-10 shrink-0 items-center justify-center rounded-full bg-secondary ring-1 ring-border"
                style={finishSwatch(reward.id) ? { background: finishSwatch(reward.id) } : undefined}
              >
                {!unlocked ? <Lock className="size-4" /> : reward.kind === "ring" ? <Flame className="size-4 text-primary" /> : null}
              </span>
              <div className="min-w-0">
                <p className="font-semibold">{reward.name}</p>
                <p className="text-xs text-muted-foreground">
                  {unlocked ? reward.description : `Level ${reward.level}${level < reward.level ? ` · ${reward.level - level} to go` : ""}`}
                </p>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function Hall({ progress }: { progress: Progress }) {
  if (progress.history.length === 0) return null;
  return (
    <section aria-labelledby="season-hall" className="space-y-4">
      <h2 id="season-hall" className="text-2xl font-bold tracking-tight">
        Seasons behind you
      </h2>
      <ul className="divide-y divide-border rounded-xl border border-border">
        {progress.history.map((season) => (
          <li key={season.key} className="flex items-center justify-between px-4 py-3 text-sm">
            <span>
              Season {season.number}: {season.name}
            </span>
            <span className="tabular-nums text-muted-foreground">Level {season.level}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

const RULES: [string, string][] = [
  ["Each minute you watch", "1 sin, up to 120 a day"],
  ["Finishing a video", "20 sin"],
  ["A performer or studio you've never watched", "30 sin"],
  ["A weekly quest", "100 sin, plus 100 for all three"],
  ["A trophy", "150 bronze · 300 silver · 600 gold"],
  ["A season trial", "500 sin"],
  ["Following someone", "10 sin, up to 5 a week"],
  ["Rating, tier-ranking or a note", "5 sin, up to 50 a day"],
  ["A fire mark", "2 sin, up to 40 a day"],
];

function HowItWorks() {
  return (
    <section aria-labelledby="season-rules" className="space-y-4">
      <div className="space-y-1">
        <h2 id="season-rules" className="text-2xl font-bold tracking-tight">
          How sin is earned
        </h2>
        <p className="text-sm text-muted-foreground">
          Every sin counts twice: towards your rank, which never falls, and towards this season's level, which starts
          again each quarter. Videos in the Vault earn nothing.
        </p>
      </div>
      <dl className="divide-y divide-border rounded-xl border border-border text-sm">
        {RULES.map(([what, worth]) => (
          <div key={what} className="flex items-center justify-between gap-4 px-4 py-3">
            <dt>{what}</dt>
            <dd className="text-right tabular-nums text-muted-foreground">{worth}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
