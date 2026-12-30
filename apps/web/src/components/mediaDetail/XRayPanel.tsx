// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import type { Performer } from "@/lib/mediaItemApi";
import { fetchPerformer, performerPortraitUrl, portraitStyle } from "@/lib/performerApi";
import type { PerformerSummary } from "../PerformerCard";
import { qk } from "@/lib/queryKeys";
import { cn } from "@/lib/utils";

async function fetchPerformers(): Promise<{ performers: PerformerSummary[] }> {
  const res = await fetch("/api/performers");
  if (!res.ok) throw new Error(`Request failed: ${res.status}`);
  return res.json();
}

/**
 * Who is in the scene, over the video itself — like a streaming service's
 * X-Ray. It comes and goes with the player's controls, so it is there when
 * you reach for the video and out of the way while you watch. A face opens
 * that performer's page.
 */
/**
 * A few lines about a performer under their name: where they're from, their
 * height and hair, and how many of their videos you have. From their page's
 * own data, so it is shared with it rather than fetched twice.
 */
function PerformerFacts({ id }: { id: number }) {
  const { data } = useQuery({ queryKey: qk.performer.detail(id), queryFn: () => fetchPerformer(id) });
  if (!data) return null;
  const looks = [data.country, data.heightCm ? `${data.heightCm} cm` : null, data.hairColor].filter(Boolean);
  return (
    <span className="mt-1.5 block text-[11px] font-medium leading-snug text-white/70 [:fullscreen_&]:mt-2 [:fullscreen_&]:text-sm">
      <span className="block text-white">
        {data.videoCount} {data.videoCount === 1 ? "video" : "videos"}
      </span>
      {looks.length > 0 && <span className="sensitive block">{looks.join(" · ")}</span>}
    </span>
  );
}

export function XRayPanel({ performers, visible }: { performers: Performer[]; visible: boolean }) {
  const navigate = useNavigate();
  // The same list every performer picture reads, so this costs no request.
  const { data } = useQuery({ queryKey: qk.performers.all, queryFn: fetchPerformers });
  const byId = new Map((data?.performers ?? []).map((performer) => [performer.id, performer]));
  if (performers.length === 0) return null;

  return (
    <div
      className={cn(
        // A strip down the left edge, clear of the toolbar at the top and the
        // controls at the bottom. The shade is all that sits behind the
        // names: no cards, so they read as credits on the picture itself.
        //
        // The strip itself never takes a click — only the people do — so the
        // video's own taps (pause, double-tap to skip) still work through it.
        //
        // Compact in the page's player; roomier once the player area is
        // fullscreen (`:fullscreen` is that area, an ancestor of this strip).
        "pointer-events-none absolute inset-y-0 left-0 z-30 flex w-64 flex-col bg-gradient-to-r from-black/80 via-black/50 to-transparent pb-20 pl-4 pr-8 pt-20 transition-all duration-300 md:w-80 [:fullscreen_&]:w-[30rem] [:fullscreen_&]:max-w-full [:fullscreen_&]:pl-8 [:fullscreen_&]:pt-28",
        visible ? "translate-x-0 opacity-100" : "-translate-x-3 opacity-0",
      )}
    >
      <p className="mb-3 text-xs font-semibold text-white/60 [:fullscreen_&]:mb-5 [:fullscreen_&]:text-sm">In this scene</p>
      <ul className="scrollbar-hide min-h-0 flex-1 space-y-3 overflow-y-auto [:fullscreen_&]:space-y-6">
        {performers.map((performer) => {
          const summary = byId.get(performer.id);
          const portrait = summary ? performerPortraitUrl(summary) : null;
          return (
            <li key={performer.id}>
              <button
                type="button"
                onClick={() =>
                  void navigate({
                    to: "/performer/$performerId",
                    params: { performerId: String(performer.id) },
                  })
                }
                tabIndex={visible ? 0 : -1}
                className={cn(
                  "group flex w-full items-center gap-3 text-left outline-none [text-shadow:0_1px_12px_rgb(0_0_0/0.8)] [:fullscreen_&]:gap-5",
                  visible && "pointer-events-auto",
                )}
              >
                {/* Their whole portrait, unframed: its foot fades into the video. */}
                <span className="block aspect-[2/3] w-14 shrink-0 overflow-hidden [mask-image:linear-gradient(to_bottom,black_60%,transparent)] [:fullscreen_&]:w-28">
                  {portrait ? (
                    <img
                      src={portrait}
                      alt=""
                      style={portraitStyle(summary!)}
                      className="sensitive size-full object-cover"
                    />
                  ) : (
                    <span className="flex size-full items-center justify-center text-4xl font-black text-white/60">
                      {performer.name.trim()[0]?.toUpperCase() ?? "?"}
                    </span>
                  )}
                </span>
                {/* Name and details beside the portrait. */}
                <span className="min-w-0 flex-1">
                  <span className="sensitive line-clamp-2 pb-0.5 text-xl font-black leading-none tracking-tight text-white transition-colors group-hover:text-primary group-focus-visible:text-primary group-focus-visible:underline md:text-2xl [:fullscreen_&]:text-4xl">
                    {performer.name}
                  </span>
                  <PerformerFacts id={performer.id} />
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
