// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * A performer's avatar inside a ring that fills with how much of their
 * catalogue you have. It fills from empty when it first shows, and moves
 * smoothly when the numbers change (a scene added, one hidden).
 */
export function HuntRing({
  performerId,
  owned,
  total,
  size = 88,
  celebrate = false,
}: {
  performerId: number;
  owned: number;
  total: number;
  size?: number;
  /** A finished hunt, seen for the first time: a glow that settles. */
  celebrate?: boolean;
}) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(frame);
  }, []);

  const stroke = Math.max(3, Math.round(size / 22));
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const fraction = total > 0 ? Math.min(1, owned / total) : 0;
  const complete = total > 0 && owned >= total;
  const inset = stroke + Math.max(2, Math.round(size / 30));

  return (
    <span
      className={cn("relative block shrink-0 rounded-full", celebrate && "animate-hunt-complete")}
      style={{ width: size, height: size }}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="absolute inset-0 -rotate-90" aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" strokeWidth={stroke} className="stroke-foreground/10" />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - (shown ? fraction : 0))}
          className={cn(
            "stroke-primary transition-[stroke-dashoffset] duration-[1400ms] ease-out",
            complete && "drop-shadow-[0_0_6px_var(--color-primary)]",
          )}
        />
      </svg>
      <img
        src={`/api/performers/${performerId}/image?kind=avatar`}
        alt=""
        loading="lazy"
        onError={(event) => {
          event.currentTarget.style.visibility = "hidden";
        }}
        className="sensitive absolute rounded-full bg-secondary object-cover"
        style={{ inset, width: size - inset * 2, height: size - inset * 2 }}
      />
      {complete && (
        <span
          className="absolute bottom-0 right-0 flex items-center justify-center rounded-full bg-primary text-primary-foreground ring-4 ring-background"
          style={{ width: Math.round(size / 3.4), height: Math.round(size / 3.4) }}
        >
          <Check className="size-[60%]" strokeWidth={3} />
        </span>
      )}
    </span>
  );
}
