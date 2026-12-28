// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useQuery } from "@tanstack/react-query";
import { formatTimestamp, useScrubSprite } from "@/lib/scrubSprite";
import { fetchCategories } from "@/lib/categoryApi";
import { useAccentColor } from "@/lib/dominantColor";
import { useMarkers } from "@/lib/markerApi";
import { useFireMarkMutations, useFireMarks } from "@/lib/fireMarksApi";
import { thumbnailUrl, type MediaItemDetail } from "@/lib/mediaItemApi";
import { useToast } from "@/lib/toast";
import { qk } from "@/lib/queryKeys";

/**
 * What the modal shows alongside the item itself: its fire marks, the seek
 * bar's preview sprite and heatmap, the category list and the accent colour.
 */
export function usePlayerData({
  viewingId,
  item,
  mode,
  mini,
  videoRef,
}: {
  viewingId: number;
  item: MediaItemDetail | undefined;
  mode: "preview" | "playing";
  mini: boolean;
  videoRef: React.RefObject<HTMLVideoElement | null>;
}) {
  const { toast } = useToast();
  const isVideo = item?.itemType === "video";
  const { data: markerData, isFetched: markersFetched } = useMarkers(viewingId, isVideo && !mini);
  // Fetched before playback too: the list under the video shows them.
  const { data: fireMarks = [] } = useFireMarks(viewingId, isVideo);
  const fireMutations = useFireMarkMutations(viewingId);
  // Asked for as soon as real playback starts, not on hover: the first build
  // takes a few seconds, and by the time you reach for the bar it is there.
  const { data: scrubSprite } = useScrubSprite(
    viewingId,
    isVideo && mode === "playing" && !mini,
  );
  const { data: heatmapData } = useQuery({
    queryKey: qk.heatmap(viewingId),
    queryFn: async () => {
      const res = await fetch(`/api/media-items/${viewingId}/heatmap`);
      if (!res.ok) return { buckets: [] as number[], predicted: null };
      // `predicted`: a guess from the picture and sound, while there are no replays yet.
      return res.json() as Promise<{ buckets: number[]; predicted?: number[] | null }>;
    },
    enabled: isVideo && mode === "playing",
    staleTime: 60_000,
  });

  const { data: categoryData } = useQuery({
    queryKey: qk.categories,
    queryFn: fetchCategories,
  });
  const categories = categoryData?.categories ?? [];
  const accent = useAccentColor(item ? thumbnailUrl(item) : null);

  /**
   * The fire button: marks this moment as hot. No naming, no dialog — it is
   * pressed in the moment — but the toast offers an undo for a slip.
   */
  function addFireMark() {
    const video = videoRef.current;
    if (!video || mode !== "playing") return;
    const at = video.currentTime;
    fireMutations.add.mutate(at, {
      onSuccess: (mark) =>
        toast({
          title: "🔥 Marked hot",
          description: formatTimestamp(at),
          variant: "success",
          ...(mark ? { action: { label: "Undo", onClick: () => fireMutations.undo.mutate(mark.id) } } : {}),
        }),
    });
  }

  return {
    fireMarks,
    addFireMark,
    markers: markerData?.markers ?? [],
    /** Where the action starts, for Skip to the action; null when unknown. */
    action: markerData?.action ?? null,
    /** Whether `action` is the answer, rather than not asked for yet. */
    actionKnown: markersFetched,
    scrubSprite,
    heatmapBuckets: heatmapData?.buckets,
    predictedHeat: heatmapData?.predicted ?? undefined,
    categories,
    accent,
  };
}
