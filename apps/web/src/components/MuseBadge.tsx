// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { Crown } from "lucide-react";
import { useMuseId } from "@/lib/museApi";
import { cn } from "@/lib/utils";

/** A "This week" mark on this week's muse, wherever they appear; nothing for anyone else. */
export function MuseBadge({ performerId, className }: { performerId: number; className?: string }) {
  const museId = useMuseId();
  if (museId !== performerId) return null;
  return (
    <span
      title="Muse of the week"
      className={cn(
        "inline-flex items-center gap-1 rounded-full bg-primary px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.2em] text-primary-foreground shadow-[0_0_12px_rgba(255,45,149,0.5)]",
        className,
      )}
    >
      <Crown className="size-3" />
      This week
    </span>
  );
}
