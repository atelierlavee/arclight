// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import type { PerformerDetail } from "@/lib/performerApi";

function formatDuration(seconds: number): string | null {
  if (!seconds) return null;
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.round((seconds % 3600) / 60);
  return hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;
}

/** How many studios get their own segment and name; the rest are "Others". */
const NAMED_STUDIOS = 5;

/** Each segment's strength of the accent, biggest studio strongest. */
const SHADES = [1, 0.75, 0.55, 0.4, 0.3];

/**
 * The shape of a performer's collection: the totals in one line, then their
 * studios as a single bar split by how many of their videos each made, the
 * biggest named underneath. Videos with no studio fold into "Others".
 *
 * Every figure is derived from the same set the grid below renders, so the
 * numbers and the page can't disagree. Each is omitted when it would be noise
 * — no "unwatched" when
 * you have seen everything — rather than printing zeroes.
 */
export function PerformerStats({ performer }: { performer: PerformerDetail }) {
  const duration = formatDuration(performer.totalDurationSeconds);

  const named = performer.studios
    .filter((studio): studio is { name: string; count: number } => studio.name !== null && studio.count > 0)
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  const total = performer.studios.reduce((sum, studio) => sum + studio.count, 0);
  const shown = named.slice(0, NAMED_STUDIOS);
  const others = total - shown.reduce((sum, studio) => sum + studio.count, 0);
  const segments = [
    ...shown.map((studio, index) => ({ name: studio.name, count: studio.count, shade: SHADES[index] })),
    ...(others > 0 ? [{ name: "Others", count: others, shade: 0.15 }] : []),
  ];

  const totals: [string, string][] = [
    [String(performer.videoCount), performer.videoCount === 1 ? "video" : "videos"],
  ];
  if (duration) totals.push([duration, "in all"]);
  if (named.length > 0) totals.push([String(named.length), named.length === 1 ? "studio" : "studios"]);

  return (
    <section aria-label="Their collection" className="space-y-6">
      <div className="space-y-3">
        <h2 className="flex items-center gap-3 text-xs font-semibold uppercase tracking-[0.35em] text-primary">
          <span className="h-px w-8 bg-primary/60" />
          Everything of theirs you own
        </h2>
        <p className="text-sm text-muted-foreground">
          {totals.map(([value, label], index) => (
            <span key={index}>
              {index > 0 && <span className="mx-2 text-foreground/25">·</span>}
              <span className="font-semibold tabular-nums text-foreground">{value}</span>
              {label && <> {label}</>}
            </span>
          ))}
        </p>
      </div>

      {segments.length > 0 && total > 0 && (
        <div className="space-y-3">
          {/* The bar: one segment per studio, its width its share. */}
          <div className="flex h-2 gap-0.5 overflow-hidden rounded-full">
            {segments.map((segment) => (
              <span
                key={segment.name}
                title={`${segment.name}: ${segment.count} ${segment.count === 1 ? "video" : "videos"}`}
                className="h-full bg-primary"
                style={{ width: `${(segment.count / total) * 100}%`, opacity: segment.shade }}
              />
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 text-sm">
            <ul className="flex flex-wrap gap-x-5 gap-y-1.5">
              {segments.map((segment) => (
                <li key={segment.name} className="flex items-center gap-2">
                  <span
                    aria-hidden
                    className="size-2 rounded-full bg-primary"
                    style={{ opacity: segment.shade }}
                  />
                  <span className="sensitive text-foreground/85">{segment.name}</span>
                  <span className="tabular-nums text-muted-foreground">{segment.count}</span>
                </li>
              ))}
            </ul>
            {performer.watch.unwatched > 0 && (
              <p className="text-muted-foreground">
                <span className="font-semibold tabular-nums text-primary">{performer.watch.unwatched}</span>{" "}
                still unwatched
              </p>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
