// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useState } from "react";
import { Play, Trash2 } from "lucide-react";
import { formatEdge, parseEdge, useCutMutations, type Cut } from "@/lib/cuts";
import { formatTimestamp } from "@/lib/scrubSprite";

/** The video's cuts, in order: play one to check it, change where it starts or ends, or put it back. */
export function CutList({
  itemId,
  cuts,
  onJump,
}: {
  itemId: number;
  cuts: Cut[];
  onJump: (seconds: number) => void;
}) {
  const { move, remove } = useCutMutations(itemId);
  const error = move.error ?? remove.error;

  if (cuts.length === 0) {
    return (
      <p className="text-xs text-muted-foreground">
        Nothing cut. While playing, press the scissors at the start of a part you never want to see, then again at its
        end. It's skipped from then on, and the file isn't changed.
      </p>
    );
  }
  const total = cuts.reduce((sum, cut) => sum + cut.endSeconds - cut.startSeconds, 0);
  return (
    <div className="space-y-3">
      <ol className="space-y-1.5">
        {cuts.map((cut) => (
          <li key={cut.id} className="flex w-fit items-center gap-2 rounded-md border border-border px-2 py-1 text-xs">
            <button
              type="button"
              onClick={() => onJump(cut.startSeconds)}
              aria-label={`Play the cut at ${formatTimestamp(cut.startSeconds)}`}
              title="Play this part once"
              className="rounded p-1 text-muted-foreground transition-colors hover:text-foreground"
            >
              <Play className="size-3.5" />
            </button>
            <EdgeInput
              label="Starts at"
              value={cut.startSeconds}
              onSave={(startSeconds) => move.mutateAsync({ ...cut, startSeconds })}
            />
            <span className="text-muted-foreground">to</span>
            <EdgeInput label="Ends at" value={cut.endSeconds} onSave={(endSeconds) => move.mutateAsync({ ...cut, endSeconds })} />
            <button
              type="button"
              onClick={() => remove.mutate(cut.id)}
              aria-label={`Put back the part at ${formatTimestamp(cut.startSeconds)}`}
              title="Delete the cut; this part plays again"
              className="rounded p-1 text-muted-foreground transition-colors hover:text-destructive"
            >
              <Trash2 className="size-3.5" />
            </button>
          </li>
        ))}
      </ol>
      <p className="text-xs text-muted-foreground">Skips {formatTimestamp(Math.round(total))} in all.</p>
      {error && <p className="text-xs text-destructive">{error.message}</p>}
    </div>
  );
}

/** A time typed as m:ss, saved on Enter or on leaving it; anything else goes back to what it was. */
function EdgeInput({ label, value, onSave }: { label: string; value: number; onSave: (seconds: number) => Promise<unknown> }) {
  const [text, setText] = useState(() => formatEdge(value));
  useEffect(() => setText(formatEdge(value)), [value]);

  function commit() {
    const seconds = parseEdge(text);
    if (seconds === null || formatEdge(seconds) === formatEdge(value)) {
      setText(formatEdge(value));
      return;
    }
    void onSave(seconds).catch(() => setText(formatEdge(value)));
  }

  return (
    <input
      aria-label={label}
      value={text}
      onChange={(event) => setText(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
      }}
      className="w-16 rounded bg-secondary px-1.5 py-1 text-center font-mono tabular-nums outline-none focus-visible:ring-1 focus-visible:ring-ring"
    />
  );
}
