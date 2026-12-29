// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useState } from "react";
import type { MomentHit } from "@/lib/visualApi";

export type MomentTrail = { moments: MomentHit[]; index: number };

/**
 * More like this moment, as the player keeps it: the second the strip was
 * opened at, and once one of its moments is playing, the list and where in
 * it you are. The player stays mounted from one video to the next, so this
 * is what lets Previous and Next go on without coming back to the strip.
 */
export function useMomentTrail() {
  const [stripAt, setStripAt] = useState<number | null>(null);
  const [trail, setTrail] = useState<MomentTrail | null>(null);

  return {
    /** The second the strip is open for, or null while it's closed. */
    stripAt,
    openStrip: (atSeconds: number) => setStripAt(Math.floor(atSeconds)),
    closeStrip: () => setStripAt(null),
    trail,
    follow: (moments: MomentHit[], index: number) => {
      setTrail({ moments, index });
      setStripAt(null);
    },
    end: () => setTrail(null),
    /** The player moved to a video: any other than the trail's own ends it. */
    videoShown: (id: number) => {
      setStripAt(null);
      setTrail((current) => (current?.moments[current.index]?.id === id ? current : null));
    },
  };
}
