// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Clapperboard, Loader2 } from "lucide-react";
import { qk } from "@/lib/queryKeys";
import { useToast } from "@/lib/toast";
import { fetchPhotoHasVideo, fetchPhotoMoment } from "@/lib/visualApi";

/**
 * Photo to moment: opens the video this photo was taken with, at the second
 * that looks most like it. Not there at all when the photo's album has no
 * video. Shoots are often photographed apart from the filming, so a weak
 * match is called the closest moment rather than this one.
 */
export function FindInVideo({
  photoId,
  className,
  onLeave,
}: {
  photoId: number;
  className: string;
  /** Puts the photo viewer away once the video opens. */
  onLeave: () => void;
}) {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [looking, setLooking] = useState(false);
  const { data: available } = useQuery({
    queryKey: qk.searchVisual.photoHasVideo(photoId),
    queryFn: () => fetchPhotoHasVideo(photoId),
    staleTime: 5 * 60_000,
  });
  if (!available) return null;

  async function find() {
    setLooking(true);
    const { moment, reason } = await fetchPhotoMoment(photoId);
    setLooking(false);
    if (!moment) {
      toast({
        title: "Couldn't find it in the video",
        description:
          reason === "notIndexed"
            ? "The photo or its video hasn't been read yet. It is done in the background; try again later."
            : undefined,
      });
      return;
    }
    if (!moment.same) {
      toast({ title: "Closest moment", description: "Nothing in the video matches this photo exactly." });
    }
    onLeave();
    void navigate({
      to: "/watch/$itemId",
      params: { itemId: String(moment.id) },
      search: { autoplay: true, t: Math.max(1, moment.atSeconds) },
    });
  }

  return (
    <button type="button" onClick={() => void find()} disabled={looking} aria-label="Find in video" title="Find in video" className={className}>
      {looking ? <Loader2 className="size-4 animate-spin" /> : <Clapperboard className="size-4" />}
    </button>
  );
}
