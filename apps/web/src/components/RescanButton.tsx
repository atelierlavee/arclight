// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Info, Loader2, RefreshCw, XCircle } from "lucide-react";
import {
  fetchLatestScanJob,
  fetchScanJob,
  invalidateAfterScan,
} from "@/lib/scanApi";
import { beginSync, fetchSyncPlan } from "@/lib/syncApi";
import { qk } from "@/lib/queryKeys";
import { cn } from "@/lib/utils";
import { RenameListSheet } from "./SyncReview";

export function RescanButton() {
  const [jobId, setJobId] = useState<number | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);
  const [background, setBackground] = useState(false);
  const queryClient = useQueryClient();

  // Sync: renames waiting for review first (the shell's review sheet asks),
  // then the scan. Null when the review was cancelled.
  const startMutation = useMutation({
    mutationFn: beginSync,
    onSuccess: (data) => {
      if (!data) return;
      setLastError(null);
      setJobId(data.id);
      setBackground(false);
    },
    onError: (error) => setLastError(error instanceof Error ? error.message : String(error)),
  });


  // Re-attaches to a scan this component did not start, or lost track of when
  // it remounted — otherwise hiding the progress and leaving the page left no
  // way to bring it back. Polls only while nothing is tracked, to notice a
  // scan started elsewhere (the auto-check, the command palette).
  const { data: latest } = useQuery({
    queryKey: qk.scanLatest,
    queryFn: fetchLatestScanJob,
    refetchInterval: jobId === null ? 5000 : false,
  });
  useEffect(() => {
    if (jobId === null && latest?.job?.status === "running") {
      setJobId(latest.job.id);
    }
  }, [jobId, latest]);

  const { data: job } = useQuery({
    queryKey: qk.scanJob(jobId),
    queryFn: () => fetchScanJob(jobId!),
    enabled: jobId !== null,
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      if (status === "completed" || status === "failed") {
        return false;
      }
      return 1000;
    },
  });

  // Runs once when a tracked job finishes, as a proper effect rather than a
  // side effect during render (which would risk double-firing under
  // StrictMode's double-invoked renders).
  useEffect(() => {
    if (jobId === null || !job) return;
    if (job.status === "completed" || job.status === "failed") {
      invalidateAfterScan(queryClient);
      if (job.status === "failed") setLastError(job.error);
    }
  }, [job, jobId, queryClient]);

  const isRunning = job?.status === "running" || startMutation.isPending;

  if (isRunning && background) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" />
        Sync running in background
        <button
          type="button"
          onClick={() => setBackground(false)}
          className="text-foreground underline-offset-2 hover:underline"
        >
          Show progress
        </button>
      </div>
    );
  }

  if (isRunning && job) {
    const percent = job.filesTotal
      ? Math.min(100, Math.round((job.filesScanned / job.filesTotal) * 100))
      : null;
    return (
      <div className="space-y-4 rounded-lg border border-border bg-card/60 p-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Loader2 className="size-4 animate-spin" /> Scanning library
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {job.filesTotal
                ? `${job.filesScanned.toLocaleString()} / ${job.filesTotal.toLocaleString()} files`
                : `${job.filesScanned.toLocaleString()} files scanned`}
            </p>
          </div>
          {percent !== null && (
            <span className="text-xl font-semibold tabular-nums">
              {percent}%
            </span>
          )}
        </div>
        <div className="h-2 overflow-hidden rounded-full bg-secondary">
          <div
            className={
              percent === null
                ? "h-full w-1/2 animate-pulse rounded-full bg-foreground"
                : "h-full rounded-full bg-foreground transition-[width]"
            }
            style={percent === null ? undefined : { width: `${percent}%` }}
          />
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-muted-foreground">
            New files and artwork are processed as they are found.
          </span>
          <button
            type="button"
            onClick={() => setBackground(true)}
            className="shrink-0 rounded-md bg-secondary px-2.5 py-1.5 text-xs transition-colors hover:bg-accent"
          >
            Run in background
          </button>
        </div>
      </div>
    );
  }

  if (job?.status === "completed") {
    return (
      <div className="flex items-center gap-2 text-sm text-emerald-500">
        <CheckCircle2 className="size-4" /> Library sync complete{" "}
        <button
          type="button"
          onClick={() => setJobId(null)}
          className="ml-2 text-xs text-muted-foreground hover:text-foreground"
        >
          Dismiss
        </button>
      </div>
    );
  }

  if (job?.status === "failed" || lastError) {
    return (
      <div className="flex items-center gap-2 text-sm text-destructive">
        <XCircle className="size-4" /> Sync failed: {lastError ?? job?.error}{" "}
        <button
          type="button"
          onClick={() => {
            setJobId(null);
            setLastError(null);
          }}
          className="ml-2 text-xs underline"
        >
          Dismiss
        </button>
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => startMutation.mutate()}
      disabled={startMutation.isPending}
      className="flex items-center gap-2 rounded-full bg-foreground/10 px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-foreground/15 disabled:opacity-50"
    >
      {startMutation.isPending ? (
        <Loader2 className="size-4 animate-spin" />
      ) : (
        <RefreshCw className="size-4" />
      )}
      Sync library
    </button>
  );
}

/**
 * One quiet line for the library's status: whether the drive is connected,
 * and how many file names the next Sync changes. The (i) lists them, old
 * name to new. Nothing when there is nothing to say.
 */
export function SyncStatus({ className }: { className?: string }) {
  const [open, setOpen] = useState(false);
  const { data: plan } = useQuery({
    queryKey: qk.syncPlan,
    queryFn: fetchSyncPlan,
    staleTime: 30_000,
  });
  if (!plan) return null;
  const ready = plan.renames.length;
  const offline = plan.offline;
  const total = ready + offline;
  if (total === 0) return null;

  const text =
    offline > 0
      ? `Drive offline · ${total.toLocaleString()} ${total === 1 ? "rename waits" : "renames wait"} for it`
      : `${ready.toLocaleString()} ${ready === 1 ? "file name" : "file names"} to update on sync`;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={cn(
          "group inline-flex items-center gap-2 text-sm text-muted-foreground transition-colors hover:text-foreground",
          className,
        )}
      >
        <span
          aria-hidden
          className={cn("size-1.5 shrink-0 rounded-full", offline > 0 ? "bg-amber-400" : "bg-foreground/70")}
        />
        {text}
        <Info aria-label="Show the files Sync will rename" className="size-3.5 opacity-60 group-hover:opacity-100" />
      </button>
      {open && (
        <RenameListSheet renames={plan.renames} waiting={plan.waiting ?? []} onClose={() => setOpen(false)} />
      )}
    </>
  );
}
