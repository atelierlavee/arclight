// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useState } from "react";
import { Scissors } from "lucide-react";
import { useCutMutations, type Cut } from "@/lib/cuts";
import { layoutMarkers, type Marker } from "@/lib/markerApi";
import { formatTimestamp } from "@/lib/scrubSprite";
import { useToast } from "@/lib/toast";
import { cn } from "@/lib/utils";

/** The part being marked: where its start was pressed, and on which video. */
type Marking = { videoId: number; start: number };

/**
 * Marking a cut from the player: one press at the start of the part, another
 * at the end. Kept in the player rather than in the button, so the seek bar
 * can draw the part as it grows.
 */
export function useCutMarking({
  videoRef,
  videoId,
  markers,
  duration,
}: {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  videoId: number;
  markers: Marker[];
  duration: number;
}) {
  const { toast } = useToast();
  const { add, remove } = useCutMutations(videoId);
  const [marking, setMarking] = useState<Marking | null>(null);
  const start = marking?.videoId === videoId ? marking.start : null;

  function save(startSeconds: number, endSeconds: number) {
    setMarking(null);
    add.mutate(
      { startSeconds, endSeconds },
      {
        onSuccess: (cuts) => {
          const saved = cuts.find((cut) => cut.startSeconds <= startSeconds + 0.1 && cut.endSeconds >= endSeconds - 0.1);
          toast({
            title: "Cut",
            description: `${formatTimestamp(startSeconds)} to ${formatTimestamp(endSeconds)} is skipped from now on`,
            variant: "success",
            ...(saved ? { action: { label: "Undo", onClick: () => remove.mutate(saved.id) } } : {}),
          });
        },
        onError: (error) => toast({ title: "Could not save the cut", description: error.message, variant: "error" }),
      },
    );
  }

  return {
    /** Where the part being marked starts, or null when none is. */
    start,
    cancel: () => setMarking(null),
    /** The scissors: the start, then the end. Either order; you may have gone back for the start. */
    press: () => {
      const at = videoRef.current?.currentTime;
      if (at === undefined) return;
      if (start === null) setMarking({ videoId, start: at });
      else save(Math.min(start, at), Math.max(start, at));
    },
    /** Cuts the chapter on screen; undefined when there isn't one. */
    chapterAt: (seconds: number) => {
      const segment = layoutMarkers(markers, duration)
        .filter((s) => s.start <= seconds && seconds < s.end)
        .at(-1);
      return segment && { title: segment.marker.title, cut: () => save(segment.start, segment.end) };
    },
  };
}

export type CutMarking = ReturnType<typeof useCutMarking>;

/** The scissors, and while a part is being marked, what to do next. */
export function CutButton({
  marking,
  currentTime,
  hasCuts,
  full,
  onSetFull,
}: {
  marking: CutMarking;
  currentTime: number;
  hasCuts: boolean;
  full: boolean;
  onSetFull: (full: boolean) => void;
}) {
  const active = marking.start !== null;
  const chapter = active ? marking.chapterAt(currentTime) : undefined;
  const pill = "flex h-9 items-center rounded-full bg-black/60 px-3 text-xs backdrop-blur-sm transition-colors hover:bg-black/80";
  return (
    <>
      <button
        type="button"
        onClick={marking.press}
        aria-pressed={active}
        aria-label={active ? "End the cut here" : "Cut a part: start here"}
        title={active ? "End the cut here" : "Cut a part you never want to see: press at its start, then at its end"}
        className={cn(
          "flex h-9 items-center gap-1.5 rounded-full text-xs backdrop-blur-sm transition-colors",
          active ? "bg-white px-3 text-black hover:bg-white/90" : "w-9 justify-center bg-black/60 hover:bg-black/80",
        )}
      >
        <Scissors className="size-4" />
        {active && <span className="tabular-nums">From {formatTimestamp(marking.start!)} · End here</span>}
      </button>
      {chapter && (
        <button type="button" onClick={chapter.cut} title={`Cut all of ${chapter.title}`} className={pill}>
          Skip this chapter
        </button>
      )}
      {active && (
        <button type="button" onClick={marking.cancel} className={pill}>
          Cancel
        </button>
      )}
      {!active && hasCuts && (
        <button
          type="button"
          onClick={() => onSetFull(!full)}
          aria-pressed={!full}
          title={full ? "Playing everything. Go back to your cut" : "Skipping what you cut. Play the full video this time"}
          className={pill}
        >
          {full ? "Full" : "Your cut"}
        </button>
      )}
    </>
  );
}

/** "Skipped 4:10 · Undo", for a few seconds after a jump. */
export function SkippedNote({ cut, onUndo }: { cut: Cut; onUndo: () => void }) {
  return (
    <div
      role="status"
      className="animate-fade-in absolute bottom-36 left-4 z-20 flex items-center gap-2 rounded-full bg-black/70 py-1 pl-3 pr-1 text-xs text-white backdrop-blur-sm"
    >
      <span className="tabular-nums">Skipped {formatTimestamp(Math.round(cut.endSeconds - cut.startSeconds))}</span>
      <button type="button" onClick={onUndo} className="rounded-full px-2 py-1 font-semibold transition-colors hover:bg-white/20">
        Undo
      </button>
    </div>
  );
}
