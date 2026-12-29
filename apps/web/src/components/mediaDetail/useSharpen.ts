// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useState } from "react";
import { usePlaybackSwitch, writePlaybackSwitch } from "@/lib/playerPrefs";
import { drawnSize, sharpenState, type SharpenState, type Size } from "@/lib/sharpen/when";
import { useToast } from "@/lib/toast";
import { canSharpen } from "./SharpenCanvas";

/** What the Picture panel says under the switch while it's on. */
export const SHARPEN_NOTE: Record<SharpenState, string> = {
  off: "For every video up to 720p shown larger than it is. Uses more battery.",
  on: "On for this video. Applies to every video up to 720p.",
  hd: "This video is already HD, so it's left as it is.",
  small: "This video isn't shown larger than it is, so there's nothing to sharpen.",
  subtitles: "Off while subtitles show.",
  elsewhere: "Off in the mini player, picture in picture and on a TV.",
  slow: "Off for this video: this computer couldn't keep up.",
  unsupported: "This browser can't sharpen video.",
};

/**
 * Sharpen for the video on screen: whether to draw it, and what the Picture
 * panel says. The switch is for all videos; giving up on one is only for
 * that one.
 */
export function useSharpen({
  videoRef,
  videoId,
  mode,
  elsewhere,
  subtitles,
}: {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  videoId: number;
  mode: "preview" | "playing";
  /** In the mini player or on a TV. */
  elsewhere: boolean;
  subtitles: boolean;
}) {
  const setting = usePlaybackSwitch("sharpen");
  const { toast } = useToast();
  const [slowFor, setSlowFor] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const [comparing, setComparing] = useState(false);
  const [pip, setPip] = useState(false);
  const [sizes, setSizes] = useState<{ video: Size; shown: Size } | null>(null);

  // The <video> is remounted with the mode, so measure and listen afresh.
  useEffect(() => {
    const video = videoRef.current;
    if (!setting || mode !== "playing" || !video) {
      setSizes(null);
      setPip(false);
      return;
    }
    const measure = () => {
      const size = { width: video.videoWidth, height: video.videoHeight };
      const density = window.devicePixelRatio || 1;
      setSizes({
        video: size,
        shown: drawnSize(size, { width: video.clientWidth * density, height: video.clientHeight * density }, getComputedStyle(video).objectFit),
      });
    };
    const onPip = () => setPip(document.pictureInPictureElement === video);
    measure();
    onPip();
    video.addEventListener("loadedmetadata", measure);
    video.addEventListener("resize", measure);
    video.addEventListener("enterpictureinpicture", onPip);
    video.addEventListener("leavepictureinpicture", onPip);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(video);
    return () => {
      video.removeEventListener("loadedmetadata", measure);
      video.removeEventListener("resize", measure);
      video.removeEventListener("enterpictureinpicture", onPip);
      video.removeEventListener("leavepictureinpicture", onPip);
      observer?.disconnect();
    };
  }, [videoRef, setting, mode, videoId]);

  const state = sharpenState({
    setting,
    supported: canSharpen() && !failed,
    tooSlow: slowFor === videoId,
    elsewhere: elsewhere || pip,
    subtitles,
    video: sizes?.video ?? null,
    shown: sizes?.shown ?? null,
  });

  return {
    setting,
    state,
    drawing: mode === "playing" && state === "on",
    comparing,
    setComparing,
    setOn: (on: boolean) => {
      writePlaybackSwitch("sharpen", on);
      // Turning it on again is asking for another try.
      if (on) {
        setSlowFor(null);
        setFailed(false);
      }
    },
    onFailed: () => setFailed(true),
    onTooSlow: () => {
      setSlowFor(videoId);
      toast({ title: "Sharpen is off for this video", description: "This computer couldn't keep up with it." });
    },
  };
}
