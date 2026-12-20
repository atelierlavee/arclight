// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, Clock, ListPlus, Play, RotateCcw } from "lucide-react";
import { framingStyle, setWatched, setWatchLater, thumbnailUrl } from "@/lib/mediaItemApi";
import { qk } from "@/lib/queryKeys";
import { cn } from "@/lib/utils";
import { ROW, playInMain, openInMain, rowClass, send } from "./shared";

export type PanelVideo = {
  id: number;
  title: string;
  durationSeconds: number | null;
  lastPositionSeconds?: number;
  thumbnailFile?: string | null;
  thumbnailPositionX?: number;
  thumbnailPositionY?: number;
  thumbnailScale?: number;
};

export type RowMenuTarget = { video: PanelVideo; x: number; y: number; resumable: boolean };

/** How long the pointer rests on a row before its preview plays. */
const PREVIEW_DELAY_MS = 350;

/**
 * A video in the panel: its frame, title and a line under it. Hovering or
 * focusing it plays its silent preview (never in discreet mode, where moving
 * pictures read across a room even blurred). A click plays it in the main
 * window; right-click opens the row menu.
 */
export function VideoRow({
  video,
  detail,
  progress,
  action,
  discreet,
  onMenu,
}: {
  video: PanelVideo;
  detail: string;
  progress?: number;
  /** What a click does: resume, play from the start, or just open its page. */
  action: "resume" | "play" | "open";
  discreet: boolean;
  onMenu: (target: RowMenuTarget) => void;
}) {
  const [previewing, setPreviewing] = useState(false);
  const timer = useRef<number | null>(null);
  const start = () => {
    if (discreet) return;
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setPreviewing(true), PREVIEW_DELAY_MS);
  };
  const stop = () => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = null;
    setPreviewing(false);
  };
  useEffect(() => () => stop(), []);
  // Discreet mode turning on mid-preview stops it.
  useEffect(() => {
    if (discreet) setPreviewing(false);
  }, [discreet]);

  return (
    <button
      {...ROW}
      type="button"
      onClick={() => (action === "open" ? openInMain(`/watch/${video.id}`) : playInMain(video.id, action === "resume"))}
      onContextMenu={(event) => {
        event.preventDefault();
        stop();
        onMenu({ video, x: event.clientX, y: event.clientY, resumable: action === "resume" });
      }}
      onMouseEnter={start}
      onMouseLeave={stop}
      onFocus={start}
      onBlur={stop}
      className={rowClass}
    >
      <span className="relative w-24 shrink-0 overflow-hidden rounded-md bg-secondary">
        <img
          src={thumbnailUrl(video, "small")}
          alt=""
          loading="lazy"
          style={framingStyle(video)}
          className="aspect-video w-full object-cover"
        />
        {previewing && (
          <video
            src={`/api/media-items/${video.id}/preview`}
            muted
            autoPlay
            loop
            playsInline
            className="absolute inset-0 h-full w-full object-cover"
          />
        )}
        {progress !== undefined && (
          <span className="absolute inset-x-0 bottom-0 h-0.5 bg-black/50">
            <span className="block h-full bg-[#ff2d95]" style={{ width: `${progress}%` }} />
          </span>
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="sensitive block truncate text-[13px] font-medium">{video.title}</span>
        <span className="block truncate text-[11px] text-muted-foreground">{detail}</span>
      </span>
    </button>
  );
}

const MENU_WIDTH = 210;
const MENU_HEIGHT = 190;

/**
 * Right-click on a video: play it from where you left off or the start, put
 * it in the queue, save it for later, or mark it watched.
 */
export function RowMenu({ target, onClose }: { target: RowMenuTarget; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [done, setDone] = useState<string | null>(null);
  const { video } = target;
  const refresh = () => void queryClient.invalidateQueries({ queryKey: qk.companion.all });
  const watchLater = useMutation({
    mutationFn: () => setWatchLater(video.id, true),
    onSuccess: () => setDone("Saved for later"),
  });
  const watched = useMutation({
    mutationFn: () => setWatched(video.id, true),
    onSuccess: () => {
      setDone("Marked watched");
      refresh();
    },
  });

  useEffect(() => {
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent && event.key !== "Escape") return;
      onClose();
    };
    window.addEventListener("blur", close);
    window.addEventListener("keydown", close);
    return () => {
      window.removeEventListener("blur", close);
      window.removeEventListener("keydown", close);
    };
  }, [onClose]);

  // Closes a moment after saying it worked.
  useEffect(() => {
    if (!done) return;
    const id = window.setTimeout(onClose, 900);
    return () => window.clearTimeout(id);
  }, [done, onClose]);

  const x = Math.min(target.x, window.innerWidth - MENU_WIDTH - 8);
  const y = Math.min(target.y, window.innerHeight - MENU_HEIGHT - 8);
  const item = (label: string, icon: React.ReactNode, run: () => void, disabled = false) => (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={run}
      className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-[13px] transition-colors hover:bg-foreground/10 disabled:opacity-50"
    >
      {icon}
      {label}
    </button>
  );

  return (
    <div className="fixed inset-0 z-50" onMouseDown={onClose} onContextMenu={(event) => event.preventDefault()}>
      <div
        role="menu"
        aria-label={video.title}
        onMouseDown={(event) => event.stopPropagation()}
        style={{ left: x, top: y, width: MENU_WIDTH }}
        className={cn(
          "absolute rounded-lg border border-foreground/10 bg-popover p-1 text-popover-foreground shadow-[0_18px_50px_-12px_rgb(0_0_0/0.8)]",
        )}
      >
        {done ? (
          <p className="flex items-center gap-2 px-2.5 py-2 text-[13px]">
            <Check className="size-3.5 text-emerald-400" />
            {done}
          </p>
        ) : (
          <>
            {target.resumable &&
              item("Resume", <Play className="size-3.5" />, () => {
                onClose();
                playInMain(video.id, true);
              })}
            {item("Play from the start", <RotateCcw className="size-3.5" />, () => {
              onClose();
              playInMain(video.id, false);
            })}
            {item("Add to queue", <ListPlus className="size-3.5" />, () => {
              send({
                type: "queue-add",
                item: {
                  id: video.id,
                  title: video.title,
                  thumbnailFile: video.thumbnailFile ?? null,
                  durationSeconds: video.durationSeconds,
                },
              });
              setDone("Added to the queue");
            })}
            {item("Watch later", <Clock className="size-3.5" />, () => watchLater.mutate(), watchLater.isPending)}
            {item("Mark watched", <Check className="size-3.5" />, () => watched.mutate(), watched.isPending)}
          </>
        )}
      </div>
    </div>
  );
}
