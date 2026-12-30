// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { Loader2, Pause } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { hasCompanion } from "@/lib/desktopBridge";
import { useIsOwner } from "@/lib/profile";
import { qk } from "@/lib/queryKeys";
import { readyActive, readyPercent, readyStepLine } from "@/lib/ready";
import { fetchLatestScanJob } from "@/lib/scanApi";

/**
 * Under Sync library: how far getting the library ready has got, what it is
 * on, and that the app has to stay open for it. Nothing once it's all done.
 */
export function ReadyStatus() {
  const isOwner = useIsOwner();
  // The top bar polls the same key, so this moves with it.
  const { data } = useQuery({ queryKey: qk.scanLatest, queryFn: fetchLatestScanJob, enabled: isOwner });
  const ready = data?.ready;
  if (!ready || ready.done >= ready.total) return null;
  const active = readyActive(ready);
  const percent = readyPercent(ready);
  const note = ready.paused
    ? `Paused while ${ready.paused}. It carries on by itself.`
    : active
      ? hasCompanion()
        ? "Keep Arc Light running until this is done. You can close the window and use your Mac as usual."
        : "You can keep using Arc Light. The server has to stay on until this is done."
      : "It starts by itself in a while. Anything on a drive that isn't connected waits for it.";
  return (
    <div className="space-y-3 p-5 md:px-6">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-sm font-semibold">
            {ready.working ? (
              <Loader2 className="size-4 shrink-0 animate-spin" />
            ) : (
              <Pause className="size-4 shrink-0 text-muted-foreground" />
            )}
            Getting your library ready
          </p>
          <p className="mt-1 text-xs tabular-nums text-muted-foreground">{readyStepLine(ready)}</p>
        </div>
        <span className="text-xl font-semibold tabular-nums">{percent}%</span>
      </div>
      <div
        role="progressbar"
        aria-label="Getting your library ready"
        aria-valuenow={percent}
        aria-valuemin={0}
        aria-valuemax={100}
        className="h-2 overflow-hidden rounded-full bg-secondary"
      >
        <div className="h-full rounded-full bg-foreground transition-[width]" style={{ width: `${percent}%` }} />
      </div>
      <p className="text-xs text-muted-foreground">{note}</p>
    </div>
  );
}
