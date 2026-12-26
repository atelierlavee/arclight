// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { memo } from "react";
import { useAppearance } from "@/lib/appearance";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { cn } from "@/lib/utils";

/**
 * The app's one ribbon: the home page's pink and violet silk, faint, held in
 * the middle of the window while the page scrolls past, behind whatever part
 * of the page it's placed in.
 *
 * Put it as the first child of a `relative isolate` box. It fills that box's
 * height and the full width of the window, and is clipped to that box, so the
 * fixed silk shows only there. No transform on the wrapper: a transform would
 * pin the silk to the box instead of the window (as it does anyway inside a
 * transformed ancestor, where it simply sits in the box). SilkWaves holds
 * still under reduced motion and on a phone.
 *
 * `className` adjusts the silk itself, such as its height in the window.
 *
 * Memoised: pages around it redraw often (hovers, playback), and it never
 * changes with them.
 */
export const PageRibbon = memo(function PageRibbon({ className }: { className?: string }) {
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-y-0 -z-10 left-[calc(50%-50vw)] right-[calc(50%-50vw)]"
      style={{ clipPath: "inset(0)" }}
    >
      <SilkWaves className={cn("fixed right-0 top-1/2 h-[55vh] w-[45%] -translate-y-1/2 opacity-20", className)} />
    </div>
  );
});

/** The silk's canvas, in its own units. */
const SILK_W = 600;
const SILK_H = 300;

/**
 * One ribbon of silk as many fine lines: each a wave, the waves shifting
 * step by step from one shape to another, so together they twist like
 * fabric. Worked out once, at load, since it never changes.
 */
function silkRibbon(
  lines: number,
  from: { amp: number; phase: number; offset: number },
  to: { amp: number; phase: number; offset: number },
  width = SILK_W,
  waves = 1.15,
): string[] {
  const out: string[] = [];
  for (let line = 0; line < lines; line++) {
    const t = line / (lines - 1);
    const amp = from.amp + (to.amp - from.amp) * t;
    const phase = from.phase + (to.phase - from.phase) * t;
    const offset = from.offset + (to.offset - from.offset) * t;
    let d = "";
    for (let x = 0; x <= width; x += 8) {
      const u = x / width;
      // Swells in the middle and eases off at the ends.
      const swell = 0.55 + 0.45 * Math.sin(u * Math.PI);
      const y = SILK_H / 2 + offset + amp * swell * Math.sin(u * Math.PI * 2 * waves + phase);
      d += `${x === 0 ? "M" : "L"}${x} ${y.toFixed(1)} `;
    }
    out.push(d);
  }
  return out;
}

/** The pink ribbon runs this many times the box's width, out to the left. */
const PINK_REACH = 2.2;
const SILK_PINK = silkRibbon(
  46,
  { amp: 70, phase: 0, offset: -10 },
  { amp: 40, phase: 1.6, offset: 20 },
  SILK_W * PINK_REACH,
  1.15 * PINK_REACH,
);
const SILK_VIOLET = silkRibbon(36, { amp: 55, phase: 2.4, offset: 10 }, { amp: 85, phase: 3.6, offset: -15 });

// The same ribbons a moment later in their sway: phase moved on, the twist
// a little different. Each line morphs to its twin and back, so the silk
// moves like fabric in a draught. Same number of points, so they morph cleanly.
const SILK_PINK_SWAY = silkRibbon(
  46,
  { amp: 58, phase: 0.9, offset: 0 },
  { amp: 52, phase: 2.3, offset: 10 },
  SILK_W * PINK_REACH,
  1.15 * PINK_REACH,
);
const SILK_VIOLET_SWAY = silkRibbon(
  36,
  { amp: 68, phase: 3.1, offset: 0 },
  { amp: 70, phase: 4.5, offset: -5 },
);

/** An eased there-and-back for a path's shape. */
function Sway({ from, to, seconds }: { from: string; to: string; seconds: number }) {
  return (
    <animate
      attributeName="d"
      values={`${from};${to};${from}`}
      keyTimes="0;0.5;1"
      calcMode="spline"
      keySplines="0.45 0 0.55 1;0.45 0 0.55 1"
      dur={`${seconds}s`}
      repeatCount="indefinite"
    />
  );
}

/**
 * Two ribbons of silk — pink and violet — drawn as fine lines twisting past
 * each other, fading in from the left so they rise out of the words beside
 * them. Purely decorative.
 */
function SilkWaves({ className }: { className?: string }) {
  const { motion } = useAppearance();
  const osReducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  // Still on a phone: the ribbons' morphing paths are animated SVG, which
  // Safari on an iPhone redraws in full every frame.
  const touch = useMediaQuery("(hover: none) and (pointer: coarse)");
  const animated = motion === "full" && !osReducedMotion && !touch;
  return (
    <div aria-hidden className={cn("pointer-events-none relative", className)}>
      {/* Pink runs long, out to the left behind the words, fading in. */}
      <svg
        viewBox={`0 0 ${SILK_W * PINK_REACH} ${SILK_H}`}
        preserveAspectRatio="none"
        fill="none"
        className="absolute right-0 top-0 h-full"
        style={{ width: `${PINK_REACH * 100}%` }}
      >
        <defs>
          <linearGradient id="silk-pink" x1="0" x2="1">
            <stop offset="0" stopColor="#ff2d95" stopOpacity="0" />
            <stop offset="0.35" stopColor="#ff2d95" />
            <stop offset="1" stopColor="#ff7ac0" />
          </linearGradient>
        </defs>
        {SILK_PINK.map((d, index) => (
          <path key={index} d={d} stroke="url(#silk-pink)" strokeWidth="0.8" opacity="0.55">
            {animated && <Sway from={d} to={SILK_PINK_SWAY[index]} seconds={9} />}
          </path>
        ))}
      </svg>
      {/* Violet stays within the box. */}
      <svg
        viewBox={`0 0 ${SILK_W} ${SILK_H}`}
        preserveAspectRatio="none"
        fill="none"
        className="absolute inset-0 size-full"
      >
        <defs>
          <linearGradient id="silk-violet" x1="0" x2="1">
            <stop offset="0" stopColor="#b026ff" stopOpacity="0" />
            <stop offset="0.35" stopColor="#b026ff" />
            <stop offset="1" stopColor="#7b2cff" />
          </linearGradient>
        </defs>
        {SILK_VIOLET.map((d, index) => (
          <path key={index} d={d} stroke="url(#silk-violet)" strokeWidth="0.8" opacity="0.45">
            {animated && <Sway from={d} to={SILK_VIOLET_SWAY[index]} seconds={7} />}
          </path>
        ))}
      </svg>
    </div>
  );
}
