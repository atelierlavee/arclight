// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useState } from "react";
import { ChevronLeft, ChevronRight, X } from "lucide-react";

/**
 * A photo library of skies, sea and fields, painted with gradients: there
 * are no real pictures to show, and nothing may be fetched. Each "photo" is
 * a horizon (sky into ground) with a sun, which reads as a landscape at a
 * glance and as a soft, out-of-focus one up close.
 */
type Shot = { sky: [string, string]; ground: string; sun: string; horizon: number; place: string; date: string };

const SHOTS: Shot[] = [
  { sky: ["#fde68a", "#fb923c"], ground: "#1e3a8a", sun: "#fff7ed", horizon: 62, place: "Beach, evening", date: "Mar 2" },
  { sky: ["#bae6fd", "#e0f2fe"], ground: "#4d7c0f", sun: "#fefce8", horizon: 70, place: "Hills", date: "Feb 18" },
  { sky: ["#1e1b4b", "#7c3aed"], ground: "#0f172a", sun: "#e9d5ff", horizon: 75, place: "Night drive", date: "Feb 11" },
  { sky: ["#fecaca", "#fda4af"], ground: "#365314", sun: "#fff1f2", horizon: 66, place: "Garden", date: "Jan 30" },
  { sky: ["#93c5fd", "#dbeafe"], ground: "#0e7490", sun: "#ffffff", horizon: 55, place: "Lake", date: "Jan 21" },
  { sky: ["#fcd34d", "#f97316"], ground: "#78350f", sun: "#fffbeb", horizon: 72, place: "Fields", date: "Jan 9" },
  { sky: ["#c7d2fe", "#e0e7ff"], ground: "#64748b", sun: "#f8fafc", horizon: 60, place: "Mountains", date: "Dec 28" },
  { sky: ["#fb7185", "#f59e0b"], ground: "#1f2937", sun: "#fff7ed", horizon: 68, place: "City, sunset", date: "Dec 14" },
  { sky: ["#a5f3fc", "#ecfeff"], ground: "#15803d", sun: "#fefce8", horizon: 64, place: "Park", date: "Dec 3" },
  { sky: ["#fdba74", "#fde68a"], ground: "#155e75", sun: "#ffffff", horizon: 58, place: "Harbour", date: "Nov 22" },
  { sky: ["#e9d5ff", "#fbcfe8"], ground: "#3f6212", sun: "#fdf4ff", horizon: 71, place: "Vineyard", date: "Nov 7" },
  { sky: ["#bfdbfe", "#f0f9ff"], ground: "#1e40af", sun: "#ffffff", horizon: 50, place: "Ferry", date: "Oct 19" },
];

function Picture({ shot, className }: { shot: Shot; className?: string }) {
  return (
    <div
      className={className}
      style={{
        background: `radial-gradient(circle at 70% ${shot.horizon - 18}%, ${shot.sun} 0 6%, transparent 7%),
          linear-gradient(to bottom, ${shot.sky[0]}, ${shot.sky[1]} ${shot.horizon}%, ${shot.ground} ${shot.horizon}%)`,
      }}
    />
  );
}

export function PhotosCover() {
  const [open, setOpen] = useState<number | null>(null);
  const shot = open === null ? null : SHOTS[open];
  return (
    <div className="flex-1 bg-white p-3 md:p-6">
      <div className="mb-3 flex items-baseline justify-between px-1">
        <h1 className="text-xl font-semibold">Recents</h1>
        <span className="text-sm text-zinc-500">{SHOTS.length} photos</span>
      </div>
      <div className="grid grid-cols-3 gap-1 sm:grid-cols-4 md:grid-cols-6">
        {SHOTS.map((item, index) => (
          <button key={item.place} type="button" onClick={() => setOpen(index)} aria-label={item.place} className="aspect-square overflow-hidden">
            <Picture shot={item} className="size-full blur-[1px] transition-transform hover:scale-105" />
          </button>
        ))}
      </div>

      {shot && open !== null && (
        <div className="fixed inset-0 z-20 flex flex-col bg-black">
          <div className="flex items-center justify-between p-3 text-white">
            <span className="text-sm">
              {shot.place} · {shot.date}
            </span>
            <button type="button" onClick={() => setOpen(null)} aria-label="Close" className="rounded-full p-2 hover:bg-white/10">
              <X className="size-5" />
            </button>
          </div>
          <div className="relative flex flex-1 items-center justify-center p-4">
            <Picture shot={shot} className="aspect-[4/3] w-full max-w-3xl blur-[2px]" />
            <button
              type="button"
              aria-label="Previous"
              onClick={() => setOpen((open - 1 + SHOTS.length) % SHOTS.length)}
              className="absolute left-3 rounded-full bg-white/10 p-2 text-white hover:bg-white/20"
            >
              <ChevronLeft className="size-6" />
            </button>
            <button
              type="button"
              aria-label="Next"
              onClick={() => setOpen((open + 1) % SHOTS.length)}
              className="absolute right-3 rounded-full bg-white/10 p-2 text-white hover:bg-white/20"
            >
              <ChevronRight className="size-6" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
