// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { Flame } from "lucide-react";
import { useAppearance } from "@/lib/appearance";
import { useToast } from "@/lib/toast";
import { qk } from "@/lib/queryKeys";
import { acknowledgeProgress, isProgress, levelFraction, useProgress, type Progress } from "@/lib/progressApi";
import { cn } from "@/lib/utils";

/**
 * Ranks and seasons in the top bar: a ring that fills through the season
 * level, the level in the middle, and a link to the Season page.
 *
 * It also owns the two side effects that have to live on every page: the
 * chosen accent finish (data-finish on <html>), and announcing what's new —
 * the one-time reveal and rank-ups full screen, level-ups and unlocks as
 * toasts — then telling the server they were seen, so each shows once.
 *
 * In discreet mode the rank's name never appears, only the level number: a
 * title like "Depraved" over someone's shoulder says too much.
 */
export function RankBadge() {
  const { data } = useProgress();
  const { discreet } = useAppearance();
  const progress = isProgress(data) ? data : null;

  useFinish(progress?.finish ?? null);
  const moment = useAnnouncements(progress, discreet);

  if (!progress) return null;
  const { level, name, number } = progress.season;
  const ember = progress.rewards.some((r) => r.id === "ring-ember" && r.unlockedAt);
  const label = discreet
    ? `Level ${level}`
    : `${progress.rank.name} · Level ${level}${number >= 1 ? ` of Season ${number}: ${name}` : ""}`;

  return (
    <>
      <Link
        to="/season"
        aria-label={label}
        title={label}
        className="relative flex size-9 shrink-0 items-center justify-center rounded-full bg-secondary text-foreground ring-1 ring-border transition-colors hover:bg-accent"
      >
        <LevelRing fraction={levelFraction(progress)} ember={ember} />
        <span className="relative text-[11px] font-bold tabular-nums">{level}</span>
      </Link>
      {moment}
    </>
  );
}

/** The season ring: a thin arc in the accent colour, glowing once the Ember ring is earned. */
function LevelRing({ fraction, ember }: { fraction: number; ember: boolean }) {
  const r = 16;
  const circumference = 2 * Math.PI * r;
  return (
    <svg
      viewBox="0 0 36 36"
      aria-hidden
      className={cn("absolute inset-0 size-full -rotate-90", ember && "drop-shadow-[0_0_4px_var(--primary)]")}
    >
      <circle cx="18" cy="18" r={r} fill="none" stroke="currentColor" strokeOpacity={0.12} strokeWidth={2.5} />
      <circle
        cx="18"
        cy="18"
        r={r}
        fill="none"
        stroke="var(--primary)"
        strokeWidth={2.5}
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={circumference * (1 - fraction)}
        className="transition-[stroke-dashoffset] duration-700"
      />
    </svg>
  );
}

/** Puts the chosen finish on <html>, where index.css picks it up. */
function useFinish(finish: string | null) {
  useEffect(() => {
    const root = document.documentElement;
    if (finish) root.setAttribute("data-finish", finish);
    else root.removeAttribute("data-finish");
  }, [finish]);
}

/** Moments already shown in this tab, so a refetch before the ack lands doesn't repeat one. */
const shown = new Set<string>();

function useAnnouncements(progress: Progress | null, discreet: boolean) {
  const { toast } = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [overlay, setOverlay] = useState<{ kind: "reveal" | "rankUp"; rank: string } | null>(null);

  useEffect(() => {
    if (!progress) return;
    const { reveal, rankUp, levelUp, unlocks } = progress.announcements;
    if (!reveal && !rankUp && !levelUp && unlocks.length === 0) return;
    const key = JSON.stringify([progress.rank.index, progress.season.key, progress.season.level, unlocks, !!reveal]);
    if (shown.has(key)) return;
    shown.add(key);

    const view = { label: "View", onClick: () => void navigate({ to: "/season" }) };
    const big = reveal ? { kind: "reveal" as const, rank: reveal.rank } : rankUp ? { kind: "rankUp" as const, rank: rankUp.rank } : null;
    if (big) {
      if (discreet) toast({ variant: "achievement", title: big.kind === "reveal" ? "Your rank is waiting" : "New rank reached", action: view });
      else setOverlay(big);
    }
    if (levelUp) {
      toast({
        variant: "achievement",
        title: `Level ${levelUp.level}.`,
        description: progress.season.number >= 1 ? `Season ${progress.season.number}: ${progress.season.name}` : undefined,
        action: view,
      });
    }
    for (const id of unlocks) {
      const reward = progress.rewards.find((r) => r.id === id);
      if (reward) toast({ variant: "achievement", title: `${reward.name} unlocked.`, description: reward.description, action: view });
    }
    // Seen once it's on screen; a failed ack just means it shows again next time.
    void acknowledgeProgress()
      .then(() => queryClient.invalidateQueries({ queryKey: qk.progress }))
      .catch(() => shown.delete(key));
  }, [progress, discreet, toast, navigate, queryClient]);

  if (!overlay) return null;
  return createPortal(
    <RankMoment
      kind={overlay.kind}
      rank={overlay.rank}
      onClose={() => setOverlay(null)}
      onSeason={() => {
        setOverlay(null);
        void navigate({ to: "/season" });
      }}
    />,
    document.body,
  );
}

/** The full-screen moment for the first reveal and every rank-up. */
export function RankMoment({
  kind,
  rank,
  onClose,
  onSeason,
}: {
  kind: "reveal" | "rankUp";
  rank: string;
  onClose: () => void;
  onSeason: () => void;
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={kind === "reveal" ? `Your rank: ${rank}` : `New rank: ${rank}`}
      className="fixed inset-0 z-[200] flex flex-col items-center justify-center gap-6 bg-black/90 px-6 text-center text-white backdrop-blur-md"
    >
      <Flame className="size-12 text-[var(--primary)] drop-shadow-[0_0_18px_var(--primary)]" aria-hidden />
      <p className="text-xs font-semibold uppercase tracking-[0.3em] text-white/60">
        {kind === "reveal" ? "Where you begin" : "Rank up"}
      </p>
      <h2 className="max-w-3xl text-5xl font-black tracking-tight sm:text-7xl">
        {kind === "reveal" ? rank : `You've become ${rank}.`}
      </h2>
      <p className="max-w-md text-base text-white/70">
        {kind === "reveal"
          ? "Every hour you've already given in has been counted. This is where you stand."
          : "There's no going back. Ranks never fall."}
      </p>
      <div className="flex gap-3">
        <button
          type="button"
          onClick={onSeason}
          className="min-h-11 rounded-md bg-white px-5 text-sm font-medium text-black hover:bg-white/90"
        >
          See your season
        </button>
        <button type="button" onClick={onClose} className="min-h-11 rounded-md px-5 text-sm text-white/70 hover:text-white">
          Continue
        </button>
      </div>
    </div>
  );
}
