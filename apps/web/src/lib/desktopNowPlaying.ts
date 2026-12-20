// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useRef } from "react";
import { hasCompanion, onDesktopCommand, reportNowPlaying, type NowPlaying } from "./desktopBridge";

/**
 * The player's half of the menu bar panel's Now playing (Mac app only).
 *
 * While this player is actually playing (not the preview), it tells the Mac
 * app what's on and where, at most once a second and at once on play, pause,
 * seek and volume. It also obeys the panel's player buttons. Called from
 * MediaPlayer, the one player that plays whole videos.
 *
 * Two players can be mounted at once (the watch page and the shell's), so
 * only the last one to start reporting speaks and listens, and only it
 * clears the report when it stops.
 */
let speaker: symbol | null = null;

type Controls = {
  item: { id: number; title: string; thumbnailFile?: string | null; durationSeconds?: number | null } | undefined;
  playing: boolean;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  hasNext: boolean;
  togglePlay: () => void;
  skip: (seconds: number) => void;
  fire: () => void;
  next: () => void;
};

const SKIP = 10;

export function useDesktopNowPlaying(controls: Controls): void {
  const enabled = hasCompanion();
  const latest = useRef(controls);
  latest.current = controls;
  // The running effect's sender, so a change to "next" can resend at once.
  const resend = useRef<() => void>(() => {});
  const { item, playing, videoRef, hasNext } = controls;
  const itemId = item?.id;

  useEffect(() => {
    const video = videoRef.current;
    if (!enabled || !playing || !video || itemId === undefined) return;
    const me = Symbol("player");
    speaker = me;

    let lastSent = 0;
    const send = () => {
      if (speaker !== me) return;
      const { item, hasNext } = latest.current;
      if (!item) return;
      lastSent = Date.now();
      const state: NowPlaying = {
        id: item.id,
        title: item.title,
        thumbnailFile: item.thumbnailFile ?? null,
        position: video.currentTime || 0,
        duration: Number.isFinite(video.duration) ? video.duration : item.durationSeconds ?? 0,
        paused: video.paused || video.ended,
        muted: video.muted,
        volume: video.volume,
        hasNext,
      };
      reportNowPlaying(state);
    };
    resend.current = send;
    const onTime = () => {
      if (Date.now() - lastSent >= 1000) send();
    };
    const now = ["play", "pause", "ended", "seeked", "volumechange", "loadedmetadata"] as const;
    now.forEach((name) => video.addEventListener(name, send));
    video.addEventListener("timeupdate", onTime);
    send();

    const off = onDesktopCommand((command) => {
      if (speaker !== me) return;
      const controls = latest.current;
      switch (command.type) {
        case "toggle-play":
          controls.togglePlay();
          break;
        case "skip-back":
          controls.skip(-SKIP);
          break;
        case "skip-forward":
          controls.skip(SKIP);
          break;
        case "fire":
          controls.fire();
          break;
        case "next":
          if (controls.hasNext) controls.next();
          break;
        case "mute":
          video.muted = !video.muted;
          break;
        case "volume":
          video.volume = command.value;
          if (command.value > 0) video.muted = false;
          break;
      }
    });

    return () => {
      now.forEach((name) => video.removeEventListener(name, send));
      video.removeEventListener("timeupdate", onTime);
      off();
      resend.current = () => {};
      if (speaker === me) {
        speaker = null;
        reportNowPlaying(null);
      }
    };
  }, [enabled, playing, videoRef, itemId]);

  // "Next" appearing or going changes the panel's button, mid-play.
  useEffect(() => {
    resend.current();
  }, [hasNext]);
}
