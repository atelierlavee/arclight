// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useQuery } from "@tanstack/react-query";
import { fetchPositionStatus } from "@/lib/aiApi";
import { qk } from "@/lib/queryKeys";
import { SettingsSection } from "./SettingsSection";

/**
 * What position chapters have learned (server: library/positionChapters.ts):
 * read-only. Hidden when visual search is off.
 */
export function PositionChaptersSection() {
  const { data } = useQuery({ queryKey: qk.ai.positions, queryFn: fetchPositionStatus, staleTime: 5 * 60_000 });
  if (!data) return null;

  const recognised = data.positions.filter((p) => p.recognised);
  const learning = data.positions.filter((p) => !p.recognised);
  const enough = data.chapteredVideos >= data.needed;

  let summary: string;
  if (!enough) {
    summary = `Learns from videos with ThePornDB chapters once ${data.needed} are indexed; ${data.chapteredVideos} so far.`;
  } else if (!data.checkedAt) {
    summary = `${data.chapteredVideos} videos with ThePornDB chapters to learn from; checking what it can tell apart.`;
  } else if (recognised.length === 0) {
    summary = `Recognises no positions yet from ${data.chapteredVideos} chaptered videos, so chapters stay unnamed.`;
  } else {
    summary = `Recognises ${recognised.length} position${recognised.length === 1 ? "" : "s"} from ${data.chapteredVideos} chaptered videos.`;
  }

  return (
    <SettingsSection
      title="Position chapters"
      description="Videos without ThePornDB chapters get chapters named by position, learned from the ones that have them. A position is only named once it's right often enough."
    >
      <p className="text-sm">{summary}</p>
      {enough && data.positions.length > 0 && (
        <ul className="space-y-1 text-sm">
          {[...recognised, ...learning].map((p) => (
            <li key={p.name} className="flex items-baseline justify-between gap-4">
              <span className={p.recognised ? "" : "text-muted-foreground"}>{p.name}</span>
              <span className="tabular-nums text-muted-foreground">
                {p.recognised ? `${Math.round(p.precision * 100)}% right` : "not named yet"}
              </span>
            </li>
          ))}
        </ul>
      )}
    </SettingsSection>
  );
}
