// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useState } from "react";

/** How long a video stays paused, untouched, before the pause screen comes up. */
export const PAUSE_SCREEN_DELAY_MS = 3000;

/** Anything that counts as reaching for the player: the controls come back and the pause screen goes. */
const WAKE_EVENTS = ["mousemove", "pointerdown", "touchstart", "keydown", "wheel"] as const;

/**
 * Whether the pause screen is up: after a few seconds paused and untouched,
 * during real playback. Any movement, tap or key puts it away and starts the
 * wait again, so it comes back once you leave the paused video alone, as the
 * streaming apps' do. Playing hides it at once.
 *
 * `active` carries every reason it may not show at all — the mini player,
 * discreet mode, casting, the setting — so this only has to know about time.
 */
export function usePauseScreen({
  videoRef,
  active,
  playing,
}: {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  active: boolean;
  playing: boolean;
}): boolean {
  const [shown, setShown] = useState(false);

  useEffect(() => {
    if (!active || playing) {
      setShown(false);
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const video = videoRef.current;
        // Paused, not finished: the end of a video has its own card.
        if (video && video.paused && !video.ended) setShown(true);
      }, PAUSE_SCREEN_DELAY_MS);
    };
    const wake = () => {
      setShown(false);
      arm();
    };
    arm();
    WAKE_EVENTS.forEach((name) => window.addEventListener(name, wake, { capture: true, passive: true }));
    return () => {
      clearTimeout(timer);
      WAKE_EVENTS.forEach((name) => window.removeEventListener(name, wake, { capture: true }));
    };
  }, [active, playing, videoRef]);

  return shown && active && !playing;
}
