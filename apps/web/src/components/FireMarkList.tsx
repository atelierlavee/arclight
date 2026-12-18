// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { Flame, Trash2 } from "lucide-react";
import { useFireMarkMutations, type FireMark } from "@/lib/fireMarksApi";
import { formatTimestamp } from "@/lib/scrubSprite";
import { useMediaQuery } from "@/lib/useMediaQuery";

/**
 * The video's fire marks, in playback order, as a list to jump back through.
 *
 * Marks have no names — they are pressed mid-scene — so each row is just its
 * time and a way to take it back. The heat strip shows where they cluster;
 * this is where a stray press gets removed.
 */
export function FireMarkList({
  itemId,
  marks,
  onJump,
}: {
  itemId: number;
  marks: FireMark[];
  onJump: (seconds: number) => void;
}) {
  const { undo } = useFireMarkMutations(itemId);
  const touch = useMediaQuery("(pointer: coarse)");

  if (marks.length === 0) {
    if (touch) {
      return (
        <p className="text-xs text-muted-foreground">
          Found the moment that made you lose it? Mark it with the flame. Replay it until you’re done.
        </p>
      );
    }
    return (
      <p className="text-xs text-muted-foreground">
        None yet. Press <kbd className="rounded border border-border px-1 font-mono text-[10px]">X</kbd> or{" "}
        <kbd className="rounded border border-border px-1 font-mono text-[10px]">B</kbd> while playing, or the
        flame on the video, to mark a moment.
      </p>
    );
  }

  // The server returns them in playback order; a mark made a moment ago is
  // appended optimistically, so sort again rather than trust the cache order.
  const sorted = [...marks].sort((a, b) => a.positionSeconds - b.positionSeconds || a.id - b.id);

  return (
    <ol className="flex flex-wrap gap-1.5">
      {sorted.map((mark) => (
        <li
          key={mark.id}
          className="group flex items-center rounded-md border border-border text-sm"
        >
          <button
            type="button"
            onClick={() => onJump(mark.positionSeconds)}
            title="Play from here"
            className="flex items-center gap-1.5 rounded-l-md px-2 py-1 font-mono text-xs tabular-nums text-orange-500 transition-colors hover:bg-accent"
          >
            <Flame className="size-3 fill-current" />
            {formatTimestamp(mark.positionSeconds)}
          </button>
          <button
            type="button"
            // A pending mark has a made-up negative id until the server answers.
            disabled={mark.id < 0}
            onClick={() => undo.mutate(mark.id)}
            aria-label={`Remove mark at ${formatTimestamp(mark.positionSeconds)}`}
            title="Remove"
            className="rounded-r-md p-1 pr-1.5 text-muted-foreground transition-colors hover:text-destructive disabled:opacity-40"
          >
            <Trash2 className="size-3.5" />
          </button>
        </li>
      ))}
    </ol>
  );
}
