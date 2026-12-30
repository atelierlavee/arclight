// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { qk } from "./queryKeys";
import { formatTimestamp } from "./scrubSprite";

/**
 * Your cut: the parts of a video this profile never wants to see (server:
 * api/cuts.ts). They never overlap; the server joins them as they're saved.
 */
export type Cut = { id: number; startSeconds: number; endSeconds: number };

/** This close to a cut's end counts as past it: a seek can land a hair early. */
const EDGE_SECONDS = 0.05;
/** A cut ending this close to the end of the video reaches it. */
const END_SECONDS = 0.5;

/** The cut a moment is inside, if any. */
export function cutAt(cuts: Cut[], seconds: number): Cut | undefined {
  return cuts.find((cut) => seconds >= cut.startSeconds && seconds < cut.endSeconds - EDGE_SECONDS);
}

export function reachesEnd(cut: Cut, duration: number): boolean {
  return duration > 0 && cut.endSeconds >= duration - END_SECONDS;
}

/** Where a play asked to start at `seconds` really starts: past the cut it lands in. */
export function startOutsideCuts(cuts: Cut[], seconds: number, duration: number): number {
  let at = seconds;
  for (let cut = cutAt(cuts, at); cut; cut = cutAt(cuts, at)) {
    // Nothing after it to start at; the player finishes the video itself.
    if (reachesEnd(cut, duration)) return at;
    at = cut.endSeconds;
  }
  return at;
}

/**
 * Where skipping `delta` seconds lands, as if the cut parts weren't there.
 * Without this, skipping back from just after a cut lands inside it and is
 * thrown forward again, and you could never get back past it.
 */
export function skipOverCuts(cuts: Cut[], from: number, delta: number): number {
  let at = from;
  let left = Math.abs(delta);
  if (delta >= 0) {
    for (const cut of cuts) {
      if (cut.endSeconds <= at) continue;
      const gap = Math.max(0, cut.startSeconds - at);
      if (left < gap) break;
      left -= gap;
      at = cut.endSeconds;
    }
    return at + left;
  }
  for (const cut of [...cuts].reverse()) {
    if (cut.startSeconds >= at) continue;
    const gap = Math.max(0, at - cut.endSeconds);
    if (left <= gap) break;
    left -= gap;
    at = cut.startSeconds;
  }
  return Math.max(0, at - left);
}

/** A cut's edge for reading and typing: m:ss, with the tenth when it isn't a whole second. */
export function formatEdge(seconds: number): string {
  const tenths = Math.round(seconds * 10) % 10;
  return formatTimestamp(Math.floor(seconds + 0.05)) + (tenths ? `.${tenths}` : "");
}

/** "4:10", "1:02:03.5" or plain seconds; null when it isn't a time. */
export function parseEdge(text: string): number | null {
  const parts = text.trim().split(":");
  if (parts.length > 3 || !parts.every((part, i) => (i === parts.length - 1 ? /^\d+(\.\d+)?$/ : /^\d+$/).test(part))) {
    return null;
  }
  return parts.reduce((total, part) => total * 60 + Number(part), 0);
}

async function send(url: string, method: string, body?: object): Promise<Cut[]> {
  const res = await fetch(url, {
    method,
    ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
  const reply = (await res.json().catch(() => null)) as { cuts?: Cut[]; error?: string } | null;
  if (!res.ok || !reply?.cuts) throw new Error(reply?.error ?? "Could not save the cut");
  return reply.cuts;
}

export function useCutList(itemId: number, enabled: boolean) {
  return useQuery({
    queryKey: qk.cuts(itemId),
    queryFn: async (): Promise<Cut[]> => {
      const res = await fetch(`/api/media-items/${itemId}/cuts`);
      return res.ok ? ((await res.json()) as { cuts: Cut[] }).cuts : [];
    },
    enabled,
    staleTime: 60_000,
  });
}

type Span = { startSeconds: number; endSeconds: number };

/** Adding, moving and deleting. Each answers with the whole list, since one cut can swallow others. */
export function useCutMutations(itemId: number) {
  const queryClient = useQueryClient();
  const onSuccess = (cuts: Cut[]) => {
    queryClient.setQueryData(qk.cuts(itemId), cuts);
    // Best bits and picture matches leave out what was cut.
    void queryClient.invalidateQueries({ queryKey: qk.bestBits });
    void queryClient.invalidateQueries({ queryKey: qk.searchVisual.all });
  };
  return {
    add: useMutation({ mutationFn: (span: Span) => send(`/api/media-items/${itemId}/cuts`, "POST", span), onSuccess }),
    move: useMutation({ mutationFn: ({ id, ...span }: Cut) => send(`/api/cuts/${id}`, "PUT", span), onSuccess }),
    remove: useMutation({ mutationFn: (id: number) => send(`/api/cuts/${id}`, "DELETE"), onSuccess }),
  };
}
