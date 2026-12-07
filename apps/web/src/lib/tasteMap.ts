// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import type { PerformerNetwork } from "./performerApi";

export type Circle = { r: number; x: number; y: number };

/** Space left between neighbouring circles, in the map's units. */
const GAP = 4;

/**
 * Packs circles around the origin without overlap, biggest in the middle.
 * Starts them on a sunflower spiral, then alternately pulls everything in
 * and pushes overlapping pairs apart; the last rounds only push, so what
 * comes out never overlaps. Deterministic: the same circles, the same map.
 */
export function pack(radii: number[], gap = GAP): Circle[] {
  const order = radii.map((r, i) => ({ r, i })).sort((a, b) => b.r - a.r || a.i - b.i);
  const mean = radii.reduce((sum, r) => sum + r, 0) / Math.max(1, radii.length);
  const placed = order.map(({ r }, k) => {
    const angle = k * 2.399963;
    const distance = Math.sqrt(k) * (mean + gap) * 1.6;
    return { r, x: Math.cos(angle) * distance, y: Math.sin(angle) * distance };
  });
  const n = placed.length;
  const rounds = n > 300 ? 120 : 240;
  for (let round = 0; round < rounds; round += 1) {
    const settling = round > rounds * 0.7;
    if (!settling) {
      for (const c of placed) {
        c.x *= 0.97;
        c.y *= 0.97;
      }
    }
    for (let a = 0; a < n; a += 1) {
      const ca = placed[a];
      for (let b = a + 1; b < n; b += 1) {
        const cb = placed[b];
        let dx = cb.x - ca.x;
        let dy = cb.y - ca.y;
        let d = Math.hypot(dx, dy);
        const want = ca.r + cb.r + gap;
        if (d >= want) continue;
        if (d < 1e-6) {
          dx = 1;
          dy = 0;
          d = 1;
        }
        // Pushed apart in proportion to the other's size: a big circle
        // barely moves for a small one.
        const push = want - d;
        const share = cb.r / (ca.r + cb.r);
        ca.x -= (dx / d) * push * share;
        ca.y -= (dy / d) * push * share;
        cb.x += (dx / d) * push * (1 - share);
        cb.y += (dy / d) * push * (1 - share);
      }
    }
  }
  const out: Circle[] = new Array(n);
  order.forEach(({ i }, k) => {
    out[i] = placed[k];
  });
  return out;
}

/** The radius of the smallest circle around the origin holding all of these. */
export function enclosing(circles: Circle[]): number {
  return circles.reduce((max, c) => Math.max(max, Math.hypot(c.x, c.y) + c.r), 0);
}

export type MapPerformer = {
  id: number;
  name: string;
  watchedSeconds: number;
  videoCount: number;
  x: number;
  y: number;
  r: number;
  node: PerformerNetwork["nodes"][number];
};

export type MapStudio = {
  /** null for the performers with no studio at all. */
  id: number | null;
  name: string;
  watchedSeconds: number;
  x: number;
  y: number;
  r: number;
  performers: MapPerformer[];
};

/** The smallest a performer's circle gets: never watched, still there. */
export const MIN_R = 9;
/** The largest: whoever you've watched most. */
export const MAX_R = 46;

/**
 * The taste map: each performer in the studio they have the most videos
 * from, sized by how long you've watched them; each studio a cluster sized
 * by what's in it. Positions are absolute, in the map's own units, centred
 * on the origin.
 */
export function layoutTasteMap(network: PerformerNetwork): { studios: MapStudio[]; radius: number } {
  const names = new Map((network.studios ?? []).map((s) => [s.id, s.name]));
  // Their home studio: most videos, then the lower id so it never flickers.
  const home = new Map<number, { studioId: number; videos: number }>();
  for (const m of network.memberships ?? []) {
    const current = home.get(m.performerId);
    if (!current || m.videos > current.videos || (m.videos === current.videos && m.studioId < current.studioId)) {
      home.set(m.performerId, { studioId: m.studioId, videos: m.videos });
    }
  }

  const most = Math.max(1, ...network.nodes.map((n) => n.watchedSeconds ?? 0));
  const clusters = new Map<number | null, MapPerformer[]>();
  for (const node of network.nodes) {
    const watched = node.watchedSeconds ?? 0;
    const performer: MapPerformer = {
      id: node.id,
      name: node.name,
      watchedSeconds: watched,
      videoCount: node.videoCount ?? 0,
      x: 0,
      y: 0,
      // By area, not radius: twice the watching, twice the ink.
      r: MIN_R + (MAX_R - MIN_R) * Math.sqrt(watched / most),
      node,
    };
    const key = home.get(node.id)?.studioId ?? null;
    const list = clusters.get(key) ?? [];
    list.push(performer);
    clusters.set(key, list);
  }

  const studios: MapStudio[] = [...clusters.entries()].map(([id, performers]) => {
    const inner = pack(performers.map((p) => p.r));
    performers.forEach((p, i) => {
      p.x = inner[i].x;
      p.y = inner[i].y;
    });
    return {
      id,
      name: id === null ? "No studio" : (names.get(id) ?? "Unknown studio"),
      watchedSeconds: performers.reduce((sum, p) => sum + p.watchedSeconds, 0),
      x: 0,
      y: 0,
      // Room around the cluster for its ring and its name.
      r: enclosing(inner) + 14,
      performers,
    };
  });
  // The studios you watch most in the middle.
  studios.sort((a, b) => b.watchedSeconds - a.watchedSeconds || b.r - a.r);
  const outer = pack(
    studios.map((s) => s.r),
    28,
  );
  studios.forEach((studio, i) => {
    studio.x = outer[i].x;
    studio.y = outer[i].y;
    for (const p of studio.performers) {
      p.x += studio.x;
      p.y += studio.y;
    }
  });
  return { studios, radius: enclosing(outer) };
}
