// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Play, X } from "lucide-react";
import type { MediaCardItem } from "../MediaCard";
import { PageRibbon } from "../PageRibbon";
import { PreviewClip } from "../PreviewClip";
import { MoodPicker } from "../MoodPicker";
import { dismissPick, fetchTastePicks, reasonLine, undoDismiss, type MoodRef, type TastePick } from "@/lib/tasteApi";
import { framingStyle, thumbnailUrl } from "@/lib/mediaItemApi";
import { fetchPerformer, performerPortraitUrl, portraitStyle } from "@/lib/performerApi";
import { qk } from "@/lib/queryKeys";
import { useToast } from "@/lib/toast";
import { cn, formatDuration } from "@/lib/utils";

type Open = (id: number, autoPlay: boolean) => void;

/** Picks asked for: enough to find a muse with several. Up to twelve are shown, hers first. */
const ASKED = 24;
const SHOWN = 12;

type Muse = { id: number; name: string };

/** The starter moods' lines; a mood of your own gets the last one. */
const MOOD_LINES: Record<string, string> = {
  "slow & sensual": "Nothing rushed tonight. Every touch lingers.",
  rough: "No gentleness tonight. Just what you came for.",
  solo: "One body, all of your attention.",
  "girls only": "Soft hands, slow kisses. Just them.",
  group: "Tonight, more is more.",
  quickie: "Short, sharp, and exactly enough.",
};

/** The line under the heading: what it knows, or what tonight's mood asks for. */
export function moodLine(mood: MoodRef): string {
  if (!mood) return "It knows what you finished, and what you finished to. No judgement. Just more.";
  return MOOD_LINES[mood.name.toLowerCase()] ?? `${mood.name}, and nothing else. Everything here agrees.`;
}

/**
 * The muse the section is built around: the one the engine names most often
 * as the reason, or else the one in the most picks. Null when no pick has a
 * muse at all.
 */
export function spotlightMuse(picks: TastePick[]): Muse | null {
  const counts = new Map<number, { muse: Muse; reasons: number; picks: number }>();
  for (const item of picks) {
    for (const performer of item.performers ?? []) {
      const entry = counts.get(performer.id) ?? { muse: performer, reasons: 0, picks: 0 };
      entry.picks += 1;
      if (item.reason.kind === "muse" && item.reason.name === performer.name) entry.reasons += 1;
      counts.set(performer.id, entry);
    }
  }
  let best: { muse: Muse; reasons: number; picks: number } | null = null;
  for (const entry of counts.values()) {
    if (!best || entry.reasons > best.reasons || (entry.reasons === best.reasons && entry.picks > best.picks)) {
      best = entry;
    }
  }
  return best?.muse ?? null;
}

/**
 * "Made for tonight": the taste engine's picks (lib/tasteApi.ts), built
 * around one muse. Her photo and name are on the left; the picks scroll
 * sideways beside it, two rows tall, hers first and then others (each
 * saying why). "Not for me" takes a pick away and teaches the
 * engine; the toast can take it back.
 *
 * Tonight's mood is chosen in the header (MoodPicker); the picks and the
 * line under the heading follow it, and a mood nothing fits says so rather
 * than showing something else.
 *
 * Renders nothing until the engine knows this profile well enough — a row
 * of guesses would be worse than no row.
 */
export function MadeForTonight({
  onOpen,
  preview,
  skip = [],
}: {
  onOpen: Open;
  preview: boolean;
  /** Videos the page already leads with, left out here. */
  skip?: number[];
}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [hovered, setHovered] = useState<number | null>(null);
  const { data } = useQuery({ queryKey: qk.taste.picks, queryFn: () => fetchTastePicks(ASKED) });

  const refresh = () => void queryClient.invalidateQueries({ queryKey: qk.taste.all });
  const dismiss = useMutation({
    mutationFn: dismissPick,
    onMutate: (id) => {
      queryClient.setQueryData<{ ready: boolean; items: TastePick[] }>(qk.taste.picks, (old) =>
        old ? { ...old, items: old.items.filter((item) => item.id !== id) } : old,
      );
    },
    onSuccess: ({ moodId }, id) => {
      toast({
        title: "Noted. Fewer like that.",
        // Takes back only the one just said, in the mood it was said in.
        action: { label: "Undo", onClick: () => void undoDismiss(id, moodId).then(refresh) },
      });
      refresh();
    },
    onError: refresh,
  });

  const all = (data?.items ?? []).filter((item) => !skip.includes(item.id));
  const muse = spotlightMuse(all);
  const hers = muse ? all.filter((item) => item.performers?.some((p) => p.id === muse.id)) : [];
  const picks = [...hers, ...all.filter((item) => !hers.includes(item))].slice(0, SHOWN);
  const mood = data?.mood ?? null;
  // With a mood on, even a few picks (or none) are shown: the mood asked for them.
  if (!data?.ready || (picks.length < 3 && !mood)) return null;

  return (
    <section
      aria-labelledby="made-for-tonight"
      className="relative isolate overflow-hidden px-6 md:px-14"
    >
      <PageRibbon className="top-[30%]" />

      {/* The word itself, enormous and hollow, behind everything. */}
      <p
        aria-hidden
        className="touch-hidden pointer-events-none absolute left-4 top-6 select-none text-[22vw] font-black uppercase leading-none tracking-tighter opacity-20 md:left-8 md:text-[16vw]"
        style={{ WebkitTextStroke: "2px var(--foreground)", color: "transparent" }}
      >
        Yours
      </p>

      <div className="relative mb-8 space-y-4 md:mb-10">
        <p className="flex items-center gap-3 text-xs font-semibold uppercase tracking-[0.3em] text-primary">
          <span className="h-px w-8 bg-primary/60" />
          Made for tonight
        </p>
        <h2 id="made-for-tonight" className="text-4xl font-black leading-[0.95] tracking-tighter md:text-6xl">
          Your <span className="text-primary">usual sins</span>
        </h2>
        <p className="max-w-xl text-sm text-muted-foreground md:text-base">{moodLine(mood)}</p>
        <MoodPicker />
      </div>

      {picks.length === 0 ? (
        <p className="relative pb-6 text-sm text-muted-foreground md:text-base">
          Nothing in your library fits this mood yet.
        </p>
      ) : (
        // From tablet width up: her photo as a portrait column, and the picks
        // beside it as a strip two rows tall that scrolls sideways.
        <div className="relative flex flex-col gap-4 md:h-[26rem] md:flex-row md:gap-5 lg:h-[30rem]">
          <Spotlight muse={muse} fallback={picks[0]} />
          <ul className="-mr-6 grid min-w-0 flex-1 snap-x auto-cols-[16rem] grid-flow-col grid-cols-none grid-rows-2 gap-4 overflow-x-auto pr-6 [mask-image:linear-gradient(to_right,black_88%,transparent)] [scrollbar-width:none] md:-mr-14 md:auto-cols-[22rem] md:gap-5 md:pr-14 lg:auto-cols-[25.5rem]">
            {picks.map((item, index) => (
              <li
                key={item.id}
                className="animate-fade-in min-h-0 snap-start [animation-fill-mode:both]"
                style={{ animationDelay: `${index * 50}ms` }}
              >
                <Frame
                  item={item}
                  reason={muse && item.performers?.some((p) => p.id === muse.id) ? null : reasonLine(item.reason)}
                  preview={preview && hovered === item.id}
                  onHover={(on) => setHovered(on ? item.id : null)}
                  onOpen={onOpen}
                  onDismiss={() => dismiss.mutate(item.id)}
                />
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/** The muse: her photo as a portrait, framed as on her page, with her name over it. */

function Spotlight({ muse, fallback }: { muse: Muse | null; fallback: TastePick }) {
  const { data: detail } = useQuery({
    queryKey: qk.performer.detail(muse?.id ?? 0),
    queryFn: () => fetchPerformer(muse!.id),
    enabled: muse != null,
  });
  // Her own photo, never the cover banner.
  const portrait = detail?.hasImage ? performerPortraitUrl(detail) : null;
  const still = fallback as MediaCardItem;
  const picture = (
    <>
      {portrait && detail ? (
        <img
          src={portrait}
          alt=""
          style={portraitStyle(detail)}
          className="sensitive absolute inset-0 size-full object-cover"
        />
      ) : (
        <img
          src={thumbnailUrl(still, "large")}
          alt=""
          style={framingStyle(still)}
          className="sensitive absolute inset-0 size-full object-cover"
        />
      )}
      <span className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/20 to-transparent" />
      {/* A wash of the brand colours from below, so she glows a little. */}
      <span className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-[#ff2d95]/20 via-[#b026ff]/5 to-transparent mix-blend-screen" />
      <span className="absolute inset-x-0 bottom-0 space-y-2 p-5 md:p-6">
        <span className="block text-[10px] font-bold uppercase tracking-[0.3em] text-primary">
          {muse ? "You keep coming back to" : "Tonight"}
        </span>
        <h3 className="sensitive text-3xl font-black leading-[0.95] tracking-tight text-white [text-shadow:0_4px_24px_rgba(0,0,0,0.6)] md:text-4xl"
        >
          {muse?.name ?? "Tonight's pick"}
        </h3>
        <span aria-hidden className="block h-0.5 w-12 rounded-full bg-gradient-to-r from-[#ff2d95] to-[#b026ff]" />
      </span>
    </>
  );
  // Portrait-shaped: two wide on a phone's screen, the row's height wider up.
  const frame =
    "relative block aspect-[3/4] shrink-0 overflow-hidden rounded-xl bg-secondary shadow-[0_0_0_1px_rgba(255,45,149,0.25),0_30px_80px_-30px_rgba(176,38,255,0.55)] sm:w-72 md:aspect-[2/3] md:h-full md:w-auto";
  return muse ? (
    <Link to="/performer/$performerId" params={{ performerId: String(muse.id) }} className={frame}>
      {picture}
    </Link>
  ) : (
    <div className={frame}>{picture}</div>
  );
}

function meta(item: TastePick): string {
  return [item.performers?.slice(0, 2).map((p) => p.name).join(", "), formatDuration(item.durationSeconds)]
    .filter(Boolean)
    .join(" · ");
}

/** One of her videos: a widescreen frame with its title over the picture. */
function Frame({
  item,
  reason,
  preview,
  onHover,
  onOpen,
  onDismiss,
}: {
  item: TastePick;
  /** Why it was picked, for a pick that isn't hers. */
  reason: string | null;
  preview: boolean;
  onHover: (on: boolean) => void;
  onOpen: Open;
  onDismiss: () => void;
}) {
  const card = item as MediaCardItem;
  return (
    <div className="group relative md:h-full" onMouseEnter={() => onHover(true)} onMouseLeave={() => onHover(false)}>
      <button
        type="button"
        onClick={() => onOpen(item.id, false)}
        className="relative block aspect-video w-full overflow-hidden rounded-xl bg-secondary text-left shadow-[0_18px_40px_-22px_rgba(0,0,0,0.9)] ring-1 ring-white/[0.06] transition-[box-shadow] duration-300 group-hover:ring-primary/50 md:aspect-auto md:h-full"
      >
        <img
          src={thumbnailUrl(card, "large")}
          alt=""
          loading="lazy"
          style={framingStyle(card)}
          className="sensitive absolute inset-0 size-full object-cover"
        />
        {preview && <PreviewClip itemId={item.id} />}
        {/* An even dark veil over the whole picture, lighter on hover. */}
        <span className="absolute inset-0 bg-black/65 transition-colors duration-300 group-hover:bg-black/45" />
        <span className="absolute inset-x-0 bottom-0 flex flex-col gap-0.5 p-4 pr-16">
          {reason && (
            <span className="sensitive block truncate text-[10px] font-bold uppercase tracking-[0.2em] text-primary">
              {reason}
            </span>
          )}
          <span className="sensitive line-clamp-1 text-base font-bold leading-snug text-white transition-colors duration-300 group-hover:text-primary">
            {item.title}
          </span>
          <span className="sensitive block truncate text-xs text-white/70">{meta(item)}</span>
        </span>
        <span className="absolute bottom-4 right-4 flex size-9 items-center justify-center rounded-full bg-white text-black opacity-0 transition-opacity group-hover:opacity-100">
          <Play className="ml-0.5 size-4 fill-current" />
        </span>
      </button>
      <button
        type="button"
        onClick={onDismiss}
        aria-label={`Not for me: ${item.title}`}
        title="Not for me"
        className={cn(
          "absolute right-3 top-3 flex size-7 items-center justify-center rounded-full bg-black/60 text-white/85 backdrop-blur-sm transition",
          "hover:bg-black/80 hover:text-white focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          "md:opacity-0 md:group-hover:opacity-100",
        )}
      >
        <X className="size-3.5" />
      </button>
    </div>
  );
}
