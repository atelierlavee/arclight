// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { framingStyle, thumbnailUrl } from "@/lib/mediaItemApi";
import { circleStyle, performerPortraitUrl } from "@/lib/performerApi";
import { qk } from "@/lib/queryKeys";
import { formatDuration } from "@/lib/utils";
import { fetchVisual, type MomentHit, type PhotoHit } from "@/lib/visualApi";

/**
 * The shared half of search: what a suggestion is, how it's fetched, and how
 * each kind of row is drawn.
 *
 * Two surfaces show these — the header field and the spotlight palette — and
 * they have to agree on what a match looks like, so the pieces live here
 * rather than being copied into the second one.
 */

export type PerformerHit = {
  id: number;
  name: string;
  hasImage: boolean;
  hasBanner: boolean;
  representativeItemId: number | null;
  imagePositionX: number;
  avatarPositionX?: number | null;
  avatarPositionY?: number | null;
  avatarScale?: number | null;
  imagePositionY: number;
  imageScale: number;
  videoCount: number;
};

export type ItemHit = {
  id: number;
  title: string;
  description: string | null;
  thumbnailFile: string | null;
  thumbnailPositionX: number;
  thumbnailPositionY: number;
  thumbnailScale: number;
  releaseDate: string | null;
  performers: { id: number; name: string }[];
  studio?: string | null;
  durationSeconds?: number | null;
  /** A few of its tags, the library's most used first (server-side). */
  tags?: string[];
};

export type Suggestions = {
  performers: PerformerHit[];
  studios: { id: number; name: string }[];
  items: ItemHit[];
};

/** A flattened row, so the keyboard can walk the groups as one list. */
export type Row =
  | { kind: "performer"; label: string; performer: PerformerHit }
  | { kind: "studio"; label: string }
  | { kind: "item"; label: string; item: ItemHit }
  /** A video found by what the query describes, not its words (AI search). */
  | { kind: "meaning"; label: string; item: ItemHit }
  /** A photo found by what it shows (visual search). */
  | { kind: "photo"; label: string; photo: PhotoHit }
  /** A moment inside a video found by what it shows; opens at that second. */
  | { kind: "moment"; label: string; moment: MomentHit }
  | { kind: "query"; label: string };

export async function fetchSuggestions(q: string): Promise<Suggestions> {
  const res = await fetch(`/api/search/suggestions?q=${encodeURIComponent(q)}`);
  if (!res.ok) throw new Error(`Suggestions failed: ${res.status}`);
  return res.json();
}

/**
 * Videos whose meaning matches the query. Empty when the server's AI is off,
 * so the group simply never appears; a failure is treated the same way, since
 * the name matches above it still work without it.
 */
export async function fetchMeaning(q: string): Promise<{ items: ItemHit[] }> {
  const res = await fetch(`/api/search/meaning?q=${encodeURIComponent(q)}`);
  if (!res.ok) return { items: [] };
  return res.json();
}

/** A circular portrait plus the name and how many videos they're in. */
export function PerformerRowContent({ performer }: { performer: PerformerHit }) {
  const portrait = performerPortraitUrl(performer);
  return (
    <>
      <span className="size-9 shrink-0 overflow-hidden rounded-full bg-secondary">
        {portrait ? (
          <img
            src={portrait}
            alt=""
            style={circleStyle(performer)}
            className="h-full w-full object-cover"
          />
        ) : (
          <span className="flex h-full w-full items-center justify-center text-xs font-semibold text-muted-foreground">
            {performer.name.trim()[0]?.toUpperCase() ?? "?"}
          </span>
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{performer.name}</span>
        <span className="block text-[11px] text-muted-foreground">
          {performer.videoCount} {performer.videoCount === 1 ? "video" : "videos"}
        </span>
      </span>
    </>
  );
}

/**
 * A tile, then the title; the cast, studio and length; the description —
 * capped at two lines so one verbose item can't push the rest of the list off
 * the screen — and a few tags.
 */
export function ItemRowContent({ item }: { item: ItemHit }) {
  const cast = item.performers.map((p) => p.name).join(", ");
  const duration = formatDuration(item.durationSeconds ?? null);
  const tags = item.tags ?? [];
  return (
    <>
      <span className="w-28 shrink-0 self-start overflow-hidden rounded-md bg-secondary sm:w-44">
        <img
          src={thumbnailUrl(item)}
          alt=""
          loading="lazy"
          style={framingStyle(item)}
          className="aspect-video w-full object-cover"
        />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-semibold leading-tight">{item.title}</span>
        {/* Each fact has its own colour and weight, so who, where and how
            long read apart at a glance rather than as one grey line. */}
        {(cast || item.studio || duration) && (
          <span className="mt-1 flex min-w-0 items-baseline gap-x-3 text-xs">
            {cast && <span className="min-w-0 shrink truncate font-semibold text-primary">{cast}</span>}
            {item.studio && (
              <span className="min-w-0 shrink truncate text-[11px] font-medium uppercase tracking-wider text-foreground">
                {item.studio}
              </span>
            )}
            {duration && (
              <span className="shrink-0 tabular-nums text-muted-foreground/70">{duration}</span>
            )}
          </span>
        )}
        {item.description && (
          <span className="mt-1 line-clamp-2 text-[11px] leading-snug text-muted-foreground/80">
            {item.description}
          </span>
        )}
        {tags.length > 0 && (
          // One line only: tags that don't fit are clipped rather than
          // wrapping the row taller.
          <span className="mt-1.5 flex h-[18px] flex-wrap gap-1 overflow-hidden">
            {tags.map((tag) => (
              <span
                key={tag}
                className="rounded-full border border-foreground/15 px-2 text-[10px] leading-4 text-muted-foreground"
              >
                {tag}
              </span>
            ))}
          </span>
        )}
      </span>
    </>
  );
}


export const MIN_QUERY_LENGTH = 2;
const DEBOUNCE_MS = 150;
/**
 * Search by meaning asks the model, so it waits for a real pause rather than
 * running on every word; and two letters say nothing about meaning.
 */
const MEANING_DEBOUNCE_MS = 450;
const MEANING_MIN_LENGTH = 3;

/**
 * Debounced suggestions for a query, flattened into one keyboard-walkable
 * list. The plain-text row is always last, so a query matching nothing named
 * still has somewhere to go.
 */
/**
 * `visual`: also look for photos and moments by what they show. Only the
 * palette asks, and only when the server says visual search is on.
 */
export function useSuggestionRows(
  value: string,
  { visual = false }: { visual?: boolean } = {},
): { rows: Row[]; ready: boolean } {
  // Separate from the caller's value so every keystroke doesn't fire a
  // request; the input stays instant while the query trails it.
  const [debounced, setDebounced] = useState(value.trim());
  const [meaningQuery, setMeaningQuery] = useState(value.trim());

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value.trim()), DEBOUNCE_MS);
    const slower = setTimeout(() => setMeaningQuery(value.trim()), MEANING_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      clearTimeout(slower);
    };
  }, [value]);

  const { data: meaning } = useQuery({
    queryKey: qk.searchMeaning.forQuery(meaningQuery),
    queryFn: () => fetchMeaning(meaningQuery),
    enabled: meaningQuery.length >= MEANING_MIN_LENGTH,
    staleTime: 60_000,
  });

  // Shares the slower debounce with meaning: both run a model on the server.
  const { data: seen } = useQuery({
    queryKey: qk.searchVisual.forQuery(meaningQuery),
    queryFn: () => fetchVisual(meaningQuery),
    enabled: visual && meaningQuery.length >= MEANING_MIN_LENGTH,
    staleTime: 60_000,
  });

  const { data } = useQuery({
    queryKey: qk.searchSuggestions.forQuery(debounced),
    queryFn: () => fetchSuggestions(debounced),
    enabled: debounced.length >= MIN_QUERY_LENGTH,
    // Suggestions for a given prefix don't change as you type past it, and
    // backspacing is common — keeping them briefly makes that feel instant.
    staleTime: 30_000,
  });

  const rows: Row[] = [
    ...(data?.performers ?? []).map((p) => ({
      kind: "performer" as const,
      label: p.name,
      performer: p,
    })),
    ...(data?.studios ?? []).map((s) => ({ kind: "studio" as const, label: s.name })),
    ...(data?.items ?? []).map((i) => ({ kind: "item" as const, label: i.title, item: i })),
  ];
  // After the name matches: a video already listed by its title isn't
  // repeated. Only for the query still typed, so a slow answer for an
  // earlier query never lands under a newer one.
  if (meaningQuery === value.trim()) {
    const listed = new Set((data?.items ?? []).map((i) => i.id));
    for (const i of meaning?.items ?? []) {
      if (!listed.has(i.id)) rows.push({ kind: "meaning", label: i.title, item: i });
    }
    if (visual) {
      for (const m of seen?.moments ?? []) rows.push({ kind: "moment", label: m.title, moment: m });
      for (const p of seen?.photos ?? []) rows.push({ kind: "photo", label: p.title, photo: p });
    }
  }
  if (value.trim()) rows.push({ kind: "query" as const, label: value.trim() });

  return { rows, ready: value.trim().length >= MIN_QUERY_LENGTH && rows.length > 0 };
}

/** Where a chosen row takes you. */
export function rowTarget(row: Row): { performer?: string; studio?: string; q?: string } {
  if (row.kind === "performer") return { performer: row.label };
  if (row.kind === "studio") return { studio: row.label };
  // An item row searches its title rather than opening the video: the grid is
  // where you can then refine, and opening a modal straight from a search box
  // would leave you nowhere to go back to.
  return { q: row.label };
}
