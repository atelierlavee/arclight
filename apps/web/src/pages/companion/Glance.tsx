// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Flame, Loader2, RefreshCw } from "lucide-react";
import type { ShellState } from "@/lib/desktopBridge";
import { weekQuery, type Muse } from "@/lib/museApi";
import { performerPortraitUrl } from "@/lib/performerApi";
import type { HiddenProgress, Progress } from "@/lib/progressApi";
import type { QuestWeek } from "@/lib/questsApi";
import { readyActive, readyPercent, readyStepLine, type Ready } from "@/lib/ready";
import { scanShare, type ScanJob } from "@/lib/scanApi";
import { qk } from "@/lib/queryKeys";
import { cn } from "@/lib/utils";
import { ROW, Section, getJson, openInMain, rowClass, send } from "./shared";

/**
 * The panel's glances at the rest of the app: the muse, pinned performers,
 * and a strip with rank, quests and the library's state.
 */

/** This week's muse, if there is one: their face and the line about them. */
export function MuseCard() {
  const { data } = useQuery({
    queryKey: qk.companion.muse,
    queryFn: () => getJson<{ muse: Muse | null }>(`/api/muse?${weekQuery()}`),
  });
  const muse = data?.muse;
  if (!muse?.performer) return null;
  const portrait = performerPortraitUrl({ ...muse.performer, representativeItemId: muse.best?.[0]?.id ?? null });
  return (
    <button
      {...ROW}
      type="button"
      onClick={() => openInMain(`/performer/${muse.performer.id}`)}
      className="mx-5 mt-4 flex w-[calc(100%-2.5rem)] items-center gap-3 rounded-xl bg-gradient-to-r from-[#ff2d95]/15 to-[#b026ff]/10 px-3 py-2.5 text-left transition-colors hover:from-[#ff2d95]/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff2d95]/50"
    >
      <span className="size-11 shrink-0 overflow-hidden rounded-full bg-secondary ring-2 ring-[#ff2d95]/60">
        {portrait && <img src={portrait} alt="" className="h-full w-full object-cover" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[10px] font-semibold uppercase tracking-[0.16em] text-[#ff5fae]">Muse of the week</span>
        <span className="sensitive block truncate text-[14px] font-semibold">{muse.performer.name}</span>
        <span className="block truncate text-[11px] text-muted-foreground">{muse.line}</span>
      </span>
    </button>
  );
}

/** Your pinned performers, one row each: their face and full name. */
export function PinnedList({ pins }: { pins: ShellState["pins"] }) {
  if (pins.length === 0) return null;
  return (
    <Section title="Pinned">
      {pins.map((pin) => (
        <PinRow key={pin.id} pin={pin} />
      ))}
    </Section>
  );
}

function PinRow({ pin }: { pin: { id: number; name: string } }) {
  const [broken, setBroken] = useState(false);
  return (
    <button {...ROW} type="button" onClick={() => openInMain(`/performer/${pin.id}`)} className={rowClass}>
      <span className="size-9 shrink-0 overflow-hidden rounded-full bg-secondary">
        {broken ? (
          <span className="flex h-full w-full items-center justify-center text-xs font-semibold text-muted-foreground">
            {pin.name.trim()[0]?.toUpperCase() ?? "?"}
          </span>
        ) : (
          // Pins only know the id; a performer without a photo falls back to the initial.
          <img
            src={`/api/performers/${pin.id}/image?kind=avatar`}
            alt=""
            onError={() => setBroken(true)}
            className="h-full w-full object-cover"
          />
        )}
      </span>
      <span className="sensitive min-w-0 flex-1 truncate text-[13px] font-medium">{pin.name}</span>
    </button>
  );
}

/**
 * One line each: your rank and season level, this week's quests, and (for
 * the owner) the Inbox and any scan, with a button to start one. In discreet
 * mode the rank's name stays hidden, as it does in the top bar.
 */
export function StatusStrip({ isOwner, discreet }: { isOwner: boolean; discreet: boolean }) {
  const progress = useQuery({
    queryKey: qk.companion.progress,
    queryFn: () => getJson<Progress | HiddenProgress>("/api/progress"),
  });
  const quests = useQuery({
    queryKey: qk.companion.quests,
    queryFn: () => getJson<QuestWeek>(`/api/quests?${weekQuery()}`),
  });
  const inbox = useQuery({
    queryKey: qk.companion.inbox,
    queryFn: () => getJson<{ count: number }>("/api/inbox/count"),
    enabled: isOwner,
  });
  const scan = useQuery({
    queryKey: qk.companion.scan,
    queryFn: () => getJson<{ job: ScanJob | null; artworkPending?: number; ready?: Ready }>("/api/scan/latest"),
    enabled: isOwner,
    // Moves while a scan runs, and slower while the videos are being read.
    refetchInterval: (query) =>
      query.state.data?.job?.status === "running" ? 2000 : readyActive(query.state.data?.ready) ? 5000 : false,
  });

  // Only a full answer: a hidden one (or anything unexpected) shows no rank.
  const rank = progress.data && !progress.data.hidden && progress.data.rank && progress.data.season ? progress.data : null;
  const questList = quests.data?.quests ?? [];
  const questsDone = questList.filter((quest) => quest.completedAt).length;
  const job = scan.data?.job;
  const running = job?.status === "running";
  const share = job && running ? scanShare(job) : null;
  const artwork = scan.data?.artworkPending ?? 0;
  const ready = scan.data?.ready;

  const line = "flex w-full items-center justify-between gap-3 px-5 py-1.5 text-left text-[12px] transition-colors hover:bg-foreground/[0.05] focus-visible:bg-foreground/[0.08] focus-visible:outline-none";
  return (
    <section className="pb-2 pt-4">
      <h2 className="px-5 pb-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">You</h2>
      {rank && (
        <button {...ROW} type="button" onClick={() => openInMain("/sins")} className={line}>
          <span className="flex items-center gap-1.5 font-medium">
            <Flame className="size-3.5 text-[#ff5fae]" />
            {discreet ? `Level ${rank.season.level}` : rank.rank.name}
          </span>
          <span className="flex min-w-0 items-center gap-2 text-muted-foreground">
            {!discreet && <span className="truncate">{rank.season.name} · Lv {rank.season.level}</span>}
            <span className="h-1 w-14 shrink-0 overflow-hidden rounded-full bg-foreground/10">
              <span
                className="block h-full bg-gradient-to-r from-[#ff2d95] to-[#b026ff]"
                style={{ width: `${Math.min(100, (rank.season.levelSin / Math.max(1, rank.season.perLevel)) * 100)}%` }}
              />
            </span>
          </span>
        </button>
      )}
      {questList.length > 0 && (
        <button {...ROW} type="button" onClick={() => openInMain("/sins")} className={line}>
          <span className="font-medium">Quests this week</span>
          <span className={cn("tabular-nums", questsDone === questList.length ? "text-emerald-400" : "text-muted-foreground")}>
            {questsDone}/{questList.length}
          </span>
        </button>
      )}
      {isOwner && (
        <div className={cn(line, "hover:bg-transparent")}>
          <button {...ROW} type="button" onClick={() => openInMain("/inbox")} className="font-medium hover:underline focus-visible:underline focus-visible:outline-none">
            Inbox <span className="tabular-nums text-muted-foreground">{inbox.data?.count ?? 0}</span>
          </button>
          <span className="flex items-center gap-2 text-muted-foreground">
            {running ? (
              <span className="flex items-center gap-1.5">
                <Loader2 className="size-3 animate-spin" />
                Scanning{share !== null ? ` ${Math.round(share * 100)}%` : "…"}
              </span>
            ) : artwork > 0 ? (
              <span>{artwork} previews left</span>
            ) : readyActive(ready) ? (
              <span className="tabular-nums" title={readyStepLine(ready) ?? undefined}>
                {ready.paused ? "Paused" : "Getting ready"} {readyPercent(ready)}%
              </span>
            ) : null}
            {!running && (
              <button
                {...ROW}
                type="button"
                onClick={() => {
                  send({ type: "scan" });
                  // The main window starts it; look again shortly to show it running.
                  window.setTimeout(() => void scan.refetch(), 1200);
                }}
                className="flex items-center gap-1 rounded-full border border-foreground/15 px-2 py-0.5 text-[11px] text-foreground transition-colors hover:bg-foreground/10 focus-visible:bg-foreground/10 focus-visible:outline-none"
              >
                <RefreshCw className="size-3" />
                Scan now
              </button>
            )}
          </span>
        </div>
      )}
    </section>
  );
}
