// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useState } from "react";
import { PICTURE_DEFAULT, pictureFilter, readPicture, writePicture, type Picture } from "@/lib/playerPrefs";

/**
 * The playing video's own picture (brightness, contrast, saturation) and
 * whether its panel is open. Each video keeps its own, so it reloads when the
 * player moves on to another one.
 */
export function usePicture(videoId: number) {
  const [picture, setPicture] = useState<Picture>(() => readPicture(videoId));
  const [open, setOpen] = useState(false);

  useEffect(() => {
    setPicture(readPicture(videoId));
    setOpen(false);
  }, [videoId]);

  function set(change: Partial<Picture>) {
    setPicture((current) => {
      const next = { ...current, ...change };
      writePicture(videoId, next);
      return next;
    });
  }

  function reset() {
    writePicture(videoId, PICTURE_DEFAULT);
    setPicture(PICTURE_DEFAULT);
  }

  return { picture, filter: pictureFilter(picture), set, reset, open, setOpen };
}
