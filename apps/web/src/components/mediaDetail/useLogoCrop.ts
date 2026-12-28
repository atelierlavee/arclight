// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { setHideLogo, type LogoCrop, type MediaItemDetail } from "@/lib/mediaItemApi";
import { logoCropStyle, type Size } from "@/lib/logoCrop";
import { qk } from "@/lib/queryKeys";
import { useToast } from "@/lib/toast";

/**
 * Hide logo while playing: the <video>'s place in the frame with the
 * watermark strip cropped off (lib/logoCrop.ts), kept right as the frame
 * changes size (cinema, full screen, the mini player) and as the video's
 * own size becomes known. Undefined when nothing is cropped.
 */
export function useLogoCrop({
  videoRef,
  crop,
  active,
  mode,
  videoId,
}: {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  /** The crop when it is on for this video; null when it isn't. */
  crop: Pick<LogoCrop, "edge" | "fraction"> | null;
  /** Real playback on this screen (not a preview, not casting). */
  active: boolean;
  mode: "preview" | "playing";
  videoId: number;
}): CSSProperties | undefined {
  const [sizes, setSizes] = useState<{ frame: Size; video: Size } | null>(null);
  const on = active && crop !== null;

  // The <video> is remounted with the mode, so measure afresh each time.
  useEffect(() => {
    const video = videoRef.current;
    const frame = video?.parentElement;
    if (!on || !video || !frame) {
      setSizes(null);
      return;
    }
    const measure = () =>
      setSizes({
        frame: { width: frame.clientWidth, height: frame.clientHeight },
        video: { width: video.videoWidth, height: video.videoHeight },
      });
    measure();
    // "resize" is the video's own size changing, as a stream can mid-way.
    video.addEventListener("loadedmetadata", measure);
    video.addEventListener("resize", measure);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(frame);
    return () => {
      video.removeEventListener("loadedmetadata", measure);
      video.removeEventListener("resize", measure);
      observer?.disconnect();
    };
  }, [videoRef, on, mode, videoId]);

  const edge = crop?.edge;
  const fraction = crop?.fraction;
  return useMemo(() => {
    if (!on || !sizes || !edge || fraction === undefined) return undefined;
    return logoCropStyle({ edge, fraction }, sizes.frame, sizes.video) ?? undefined;
  }, [on, sizes, edge, fraction]);
}

/** The Picture panel's Hide logo switch: this video's own choice, saved for every profile. */
export function useHideLogoToggle(itemId: number) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  return async (hide: boolean) => {
    try {
      const logoCrop = await setHideLogo(itemId, hide);
      queryClient.setQueryData<MediaItemDetail>(qk.mediaItem.detail(itemId), (item) => item && { ...item, logoCrop });
    } catch {
      toast({ title: "Could not change Hide logo", variant: "error" });
    }
  };
}
