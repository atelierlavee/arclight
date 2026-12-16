// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useState } from "react";
import { fetchDiskVideos, type DiskVideo } from "./diskApi";
import { openWatchPage } from "./appEvents";
import { useQueue } from "./queue";
import { useToast } from "./toast";

export type FolderPlayMode = "all" | "shuffle" | "resume";

/** A fresh shuffled copy (Fisher–Yates). */
export function shuffled<T>(items: T[], random = Math.random): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * What to play for each mode, first video first.
 * - all: everything, in path order.
 * - shuffle: everything, in a random order.
 * - resume: a video you're part-way through if there is one, then the rest
 *   of what's unwatched, in path order — picking a folder up where you left it.
 */
export function playOrder(videos: DiskVideo[], mode: FolderPlayMode, random = Math.random): DiskVideo[] {
  if (mode === "all") return videos;
  if (mode === "shuffle") return shuffled(videos, random);
  const unwatched = videos.filter((v) => !v.watched);
  const started = unwatched.findIndex((v) => v.positionSeconds > 0);
  if (started <= 0) return unwatched;
  return [unwatched[started], ...unwatched.slice(0, started), ...unwatched.slice(started + 1)];
}

/** Plays a folder through: the first video now, the rest queued behind it in place of the old queue. */
export function useFolderPlayback(root: number | null) {
  const { add, clear } = useQueue();
  const { toast } = useToast();
  const [busy, setBusy] = useState<string | null>(null);

  const play = async (path: string, mode: FolderPlayMode) => {
    if (root === null || busy) return;
    setBusy(`${path}\u0000${mode}`);
    try {
      const order = playOrder(await fetchDiskVideos(root, path), mode);
      if (!order[0]) {
        toast({ title: mode === "resume" ? "Everything here is watched" : "No videos here" });
        return;
      }
      clear();
      for (const video of order.slice(1)) {
        add({
          id: video.id,
          title: video.title,
          thumbnailFile: video.thumbnailFile,
          durationSeconds: video.durationSeconds,
        });
      }
      openWatchPage(order[0].id, { resume: mode === "resume" });
    } catch {
      toast({ title: "Couldn't load the videos" });
    } finally {
      setBusy(null);
    }
  };

  return { play, busy };
}
