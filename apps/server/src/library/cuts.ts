// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { and, asc, eq, inArray, sql, type SQL, type SQLWrapper } from "drizzle-orm";
import { db } from "../db/client.js";
import { profileCuts } from "../db/schema.js";

/**
 * Your cut, for everything on the server that picks moments out of a video:
 * a part a profile cut isn't a best bit, a moment, a match for a picture or a
 * hover preview either.
 */

export type Span = { startSeconds: number; endSeconds: number };

/** Sorted, with any that touch or overlap joined into one. */
export function mergeSpans(spans: Span[]): Span[] {
  const out: Span[] = [];
  for (const span of [...spans].sort((a, b) => a.startSeconds - b.startSeconds)) {
    const last = out.at(-1);
    if (last && span.startSeconds <= last.endSeconds) {
      last.endSeconds = Math.max(last.endSeconds, span.endSeconds);
    } else {
      out.push({ startSeconds: span.startSeconds, endSeconds: span.endSeconds });
    }
  }
  return out;
}

export function touchesCut(start: number, end: number, cuts: Span[]): boolean {
  return cuts.some((cut) => cut.startSeconds < end && cut.endSeconds > start);
}

/** The longest piece of a stretch that wasn't cut, or null when all of it was. */
export function uncutPart(start: number, end: number, cuts: Span[]): [number, number] | null {
  let best: [number, number] | null = null;
  let from = start;
  const offer = (to: number) => {
    if (to > from && (!best || to - from > best[1] - best[0])) best = [from, to];
  };
  for (const cut of mergeSpans(cuts)) {
    if (cut.endSeconds <= from) continue;
    if (cut.startSeconds >= end) break;
    offer(cut.startSeconds);
    from = cut.endSeconds;
  }
  offer(end);
  return best;
}

/** For a query over moments: true where the second starting at `at` touches none of the profile's cuts. */
export function outsideCuts(profileId: number, mediaItemId: SQLWrapper, at: SQLWrapper): SQL {
  return sql`not exists (
    select 1 from ${profileCuts}
    where ${profileCuts.profileId} = ${profileId} and ${profileCuts.mediaItemId} = ${mediaItemId}
      and ${profileCuts.startSeconds} < ${at} + 1 and ${profileCuts.endSeconds} > ${at}
  )`;
}

/** A profile's cuts by video: every video's, or only those asked for. */
export async function cutsByVideo(profileId: number, videoIds?: number[]): Promise<Map<number, Span[]>> {
  if (videoIds?.length === 0) return new Map();
  const rows = await db
    .select({
      id: profileCuts.mediaItemId,
      startSeconds: profileCuts.startSeconds,
      endSeconds: profileCuts.endSeconds,
    })
    .from(profileCuts)
    .where(
      and(
        eq(profileCuts.profileId, profileId),
        videoIds ? inArray(profileCuts.mediaItemId, videoIds) : undefined,
      ),
    )
    .orderBy(asc(profileCuts.startSeconds));
  const out = new Map<number, Span[]>();
  for (const { id, ...span } of rows) {
    const list = out.get(id);
    if (list) list.push(span);
    else out.set(id, [span]);
  }
  return out;
}
