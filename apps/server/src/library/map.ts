// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { sql } from "drizzle-orm";
import { UMAP } from "umap-js";
import { db } from "../db/client.js";
import { mapClusters, mapMeta, mapPoints } from "../db/schema.js";
import { vectorsReady } from "../ai/vectorStore.js";
import { aiEnabled, chat, chatReady, EMBED_MODEL } from "../ai/ollama.js";
import { IMAGE_MODEL } from "../ai/clip.js";
import { busyReason } from "../ai/busy.js";

/**
 * The library map: every video placed on one 2D map where similar scenes sit
 * together, grouped into named regions.
 *
 * Each video gets a fingerprint from what the library knows about it:
 *
 *   meaning  its text vector (what "More like this" uses)
 *   picture  the average of its frame vectors (what visual search uses)
 *   details  its tags (rare ones count more), muses and studio, hashed into a
 *            fixed-size vector — so the map works without AI too, if coarser
 *
 * UMAP squeezes the fingerprints to 2D, keeping neighbours neighbours, and
 * k-means on the result draws the regions. Each region is named by the local
 * model when one is running, otherwise after its most telling tags; the
 * owner can rename any, and the name stays while the region does.
 *
 * Laid out in full rarely — a map that moves under you is no map — and new
 * videos are placed beside their nearest neighbours in between. Built in the
 * background, never while a video plays or Ask answers (ai/busy.ts).
 */

const DETAIL_DIMS = 256;
const PART_WEIGHTS = { meaning: 1, picture: 0.8, details: 0.7 } as const;
/** The map's coordinates run 0–1000 on its longer side. */
const SPAN = 1000;
/** A full re-layout once this share of the videos arrived since the last one… */
const NEWCOMER_SHARE = 0.15;
/** …or a week has passed with anything new. */
const RELAYOUT_AFTER_MS = 7 * 86_400_000;
const FIRST_CHECK_MS = 3 * 60_000;
const CHECK_EVERY_MS = 30 * 60_000;
/** The size of each video's own faint mark in its fingerprint (see fingerprints()). */
const JITTER = 0.01;
/** Neighbours a newcomer is placed among. */
const NEIGHBOURS = 5;

let building = false;

export function mapBuilding(): boolean {
  return building;
}

type Fingerprints = { ids: number[]; vectors: number[][]; source: "vectors" | "details" };

/** Videos that belong on the map: in the library, approved, file present. */
async function mappableIds(): Promise<number[]> {
  const { rows } = await db.execute<{ id: number }>(sql`
    select mi.id from media_items mi
    join media_item_types t on t.id = mi.item_type_id and t.name = 'video'
    where mi.in_scope = true and mi.missing_since is null and mi.triaged_at is not null
    order by mi.id`);
  return rows.map((r) => r.id);
}

function parseVector(text: string): number[] {
  return text.slice(1, -1).split(",").map(Number);
}

function scaleTo(v: number[], length: number): number[] {
  const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0));
  return n > 0 ? v.map((x) => (x / n) * length) : v.map(() => 0);
}

/** Two small, stable hashes of a string, for spreading a detail over a few slots. */
function hashes(key: string): [number, number, number] {
  let a = 2166136261;
  let b = 5381;
  for (let i = 0; i < key.length; i++) {
    a = Math.imul(a ^ key.charCodeAt(i), 16777619);
    b = (Math.imul(b, 33) + key.charCodeAt(i)) | 0;
  }
  return [(a >>> 0) % DETAIL_DIMS, (b >>> 0) % DETAIL_DIMS, ((a ^ b) >>> 0) % DETAIL_DIMS];
}

async function fingerprints(ids: number[]): Promise<Fingerprints> {
  if (ids.length === 0) return { ids, vectors: [], source: "details" };
  const index = new Map(ids.map((id, i) => [id, i]));
  const details = ids.map(() => new Array<number>(DETAIL_DIMS).fill(0));

  const [tagged, cast, studio] = await Promise.all([
    db.execute<{ item: number; id: number }>(sql`select media_item_id as item, tag_id as id from media_item_tags`),
    db.execute<{ item: number; id: number }>(sql`select media_item_id as item, performer_id as id from media_item_performers`),
    db.execute<{ item: number; id: number | null }>(sql`select id as item, studio_id as id from media_items where studio_id is not null`),
  ]);
  const df = new Map<number, number>();
  for (const r of tagged.rows) if (index.has(r.item)) df.set(r.id, (df.get(r.id) ?? 0) + 1);
  const add = (item: number, key: string, weight: number) => {
    const i = index.get(item);
    if (i === undefined) return;
    const [h1, h2, h3] = hashes(key);
    details[i][h1] += weight;
    details[i][h2] -= weight * 0.5;
    details[i][h3] += weight * 0.5;
  };
  const n = ids.length;
  for (const r of tagged.rows) add(r.item, `t${r.id}`, Math.log((n + 1) / ((df.get(r.id) ?? 0) + 1)) + 0.1);
  for (const r of cast.rows) add(r.item, `p${r.id}`, 1.5);
  for (const r of studio.rows) if (r.id !== null) add(r.item, `s${r.id}`, 1);

  const meaning = new Map<number, number[]>();
  const picture = new Map<number, number[]>();
  if (vectorsReady()) {
    const [texts, frames] = await Promise.all([
      db.execute<{ id: number; v: string }>(sql`
        select media_item_id as id, embedding::text as v from media_item_embeddings where model = ${EMBED_MODEL}`),
      db.execute<{ id: number; v: string }>(sql`
        select media_item_id as id, avg(embedding)::text as v from video_frame_embeddings
        where model = ${IMAGE_MODEL} group by 1`),
    ]);
    for (const r of texts.rows) if (index.has(r.id)) meaning.set(r.id, parseVector(r.v));
    for (const r of frames.rows) if (index.has(r.id)) picture.set(r.id, parseVector(r.v));
  }
  const withVectors = ids.filter((id) => meaning.has(id) || picture.has(id)).length;
  const source = withVectors >= ids.length / 2 && withVectors > 0 ? "vectors" : "details";
  const meaningDims = meaning.values().next().value?.length ?? 0;
  const pictureDims = picture.values().next().value?.length ?? 0;

  const vectors = ids.map((id, i) => {
    const parts: number[] = [];
    if (source === "vectors") {
      if (meaningDims) parts.push(...(meaning.has(id) ? scaleTo(meaning.get(id)!, PART_WEIGHTS.meaning) : new Array(meaningDims).fill(0)));
      if (pictureDims) parts.push(...(picture.has(id) ? scaleTo(picture.get(id)!, PART_WEIGHTS.picture) : new Array(pictureDims).fill(0)));
    }
    parts.push(...scaleTo(details[i], source === "vectors" ? PART_WEIGHTS.details : 1));
    // A faint mark of its own on every video. Videos with exactly the same
    // tags, muse and studio would otherwise be identical, and UMAP cannot
    // tell a crowd of identical points apart from their neighbours — the
    // whole group smears across the map. This is far below any real
    // difference, and fixed per video, so the layout stays repeatable.
    const jitter = seeded(id);
    for (let k = 0; k < parts.length; k++) parts[k] += (jitter() - 0.5) * JITTER;
    return parts;
  });
  return { ids, vectors, source };
}

function cosineDistance(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na > 0 && nb > 0 ? 1 - dot / Math.sqrt(na * nb) : 1;
}

/** A seeded random source, so the same library lays out the same way. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const breathe = () => new Promise<void>((resolve) => setImmediate(resolve));

/** 2D positions for the fingerprints, spread over 0–SPAN. */
export async function layOut(vectors: number[][], seed = 1): Promise<[number, number][]> {
  const n = vectors.length;
  if (n === 0) return [];
  let points: number[][];
  if (n < 6) {
    // Too few for UMAP to mean anything: a small ring.
    points = vectors.map((_, i) => [Math.cos((2 * Math.PI * i) / n), Math.sin((2 * Math.PI * i) / n)]);
  } else {
    const umap = new UMAP({
      nComponents: 2,
      nNeighbors: Math.min(15, n - 1),
      minDist: 0.2,
      distanceFn: cosineDistance,
      random: seeded(seed),
    });
    const epochs = umap.initializeFit(vectors);
    for (let i = 0; i < epochs; i++) {
      umap.step();
      // Often: someone may be using the app while this runs.
      if (i % 5 === 0) await breathe();
    }
    points = umap.getEmbedding();
  }
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const range = Math.max(maxX - minX, maxY - minY) || 1;
  // Centred in the square, with a margin so nothing sits on the edge.
  const offX = (range - (maxX - minX)) / 2;
  const offY = (range - (maxY - minY)) / 2;
  return points.map(([x, y]) => [
    Math.round(((x - minX + offX) / range) * SPAN * 0.9 + SPAN * 0.05),
    Math.round(((y - minY + offY) / range) * SPAN * 0.9 + SPAN * 0.05),
  ]);
}

/** Regions on the map: k-means over the positions, k growing with the library. */
export function regions(points: [number, number][], seed = 1): number[] {
  const n = points.length;
  if (n === 0) return [];
  const k = Math.max(1, Math.min(24, n, Math.round(Math.sqrt(n / 4))));
  const random = seeded(seed);
  // k-means++: each next centre far from the ones chosen.
  const centres: [number, number][] = [points[Math.floor(random() * n)]];
  while (centres.length < k) {
    const d = points.map((p) => Math.min(...centres.map((c) => (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2)));
    const total = d.reduce((a, b) => a + b, 0);
    let roll = random() * total;
    let pick = 0;
    for (; pick < n - 1; pick++) {
      roll -= d[pick];
      if (roll <= 0) break;
    }
    centres.push(points[pick]);
  }
  const assign = new Array<number>(n).fill(0);
  for (let round = 0; round < 40; round++) {
    let moved = false;
    for (let i = 0; i < n; i++) {
      let best = 0;
      let bestD = Infinity;
      for (let c = 0; c < k; c++) {
        const d = (points[i][0] - centres[c][0]) ** 2 + (points[i][1] - centres[c][1]) ** 2;
        if (d < bestD) {
          bestD = d;
          best = c;
        }
      }
      if (assign[i] !== best) {
        assign[i] = best;
        moved = true;
      }
    }
    for (let c = 0; c < k; c++) {
      const members = points.filter((_, i) => assign[i] === c);
      if (members.length) centres[c] = [members.reduce((s, p) => s + p[0], 0) / members.length, members.reduce((s, p) => s + p[1], 0) / members.length];
    }
    if (!moved && round > 0) break;
  }
  // Numbered by size from 1, largest first, with no gaps.
  const sizes = new Map<number, number>();
  for (const a of assign) sizes.set(a, (sizes.get(a) ?? 0) + 1);
  const order = [...sizes.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]).map(([c]) => c);
  const renumber = new Map(order.map((c, i) => [c, i + 1]));
  return assign.map((a) => renumber.get(a)!);
}

/** A region's name from what sets it apart: its most telling tags, else its studio or muse. */
async function namesFromDetails(ids: number[], cluster: number[]): Promise<Map<number, string>> {
  const member = new Map(ids.map((id, i) => [id, cluster[i]]));
  const sizes = new Map<number, number>();
  for (const c of cluster) sizes.set(c, (sizes.get(c) ?? 0) + 1);
  const [tagged, studios, cast] = await Promise.all([
    db.execute<{ item: number; name: string }>(sql`select mit.media_item_id as item, t.name from media_item_tags mit join tags t on t.id = mit.tag_id`),
    db.execute<{ item: number; name: string }>(sql`select mi.id as item, s.name from media_items mi join studios s on s.id = mi.studio_id`),
    db.execute<{ item: number; name: string }>(sql`select mip.media_item_id as item, p.name from media_item_performers mip join performers p on p.id = mip.performer_id`),
  ]);
  const tally = (rows: { item: number; name: string }[]) => {
    const overall = new Map<string, number>();
    const per = new Map<number, Map<string, number>>();
    for (const r of rows) {
      const c = member.get(r.item);
      if (c === undefined) continue;
      overall.set(r.name, (overall.get(r.name) ?? 0) + 1);
      const m = per.get(c) ?? new Map<string, number>();
      m.set(r.name, (m.get(r.name) ?? 0) + 1);
      per.set(c, m);
    }
    return { overall, per };
  };
  const tags = tally(tagged.rows);
  const studio = tally(studios.rows);
  const muse = tally(cast.rows);
  const total = ids.length;
  const names = new Map<number, string>();
  for (const [c, size] of sizes) {
    const telling = [...(tags.per.get(c) ?? new Map<string, number>())]
      .filter(([, count]) => count >= Math.max(2, size * 0.15))
      .map(([name, count]) => {
        const share = count / size;
        const lift = share / ((tags.overall.get(name) ?? count) / total);
        return { name, score: share * Math.log(lift + 1) };
      })
      .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
      .slice(0, 2)
      .map((t) => t.name);
    const mostOf = (t: typeof studio) =>
      [...(t.per.get(c) ?? new Map<string, number>())]
        .filter(([, count]) => count >= Math.max(2, size * 0.3))
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0];
    names.set(c, telling.length ? telling.join(" · ") : (mostOf(studio) ?? mostOf(muse) ?? "Uncharted"));
  }
  return names;
}

/** Asks the local model for a short, evocative name per region; keeps the tag name on any failure. */
async function namesFromModel(ids: number[], cluster: number[], fallback: Map<number, string>): Promise<Map<number, string>> {
  if (!aiEnabled() || !(await chatReady().catch(() => false))) return fallback;
  const out = new Map(fallback);
  const byCluster = new Map<number, number[]>();
  ids.forEach((id, i) => byCluster.set(cluster[i], [...(byCluster.get(cluster[i]) ?? []), id]));
  for (const [c, members] of byCluster) {
    const sample = members.slice(0, 12);
    const { rows } = await db.execute<{ title: string }>(sql`select title from media_items where id in ${sample}`);
    try {
      const reply = await chat({
        messages: [
          {
            role: "system",
            content:
              "You name regions on a map of a private adult video library. Reply with only the name: 2 to 4 words, evocative but plain, no quotes, no punctuation at the end, no performer names.",
          },
          {
            role: "user",
            content: `What these videos share: ${fallback.get(c) ?? ""}. Some titles: ${rows.map((r) => r.title).join("; ")}`,
          },
        ],
        tools: [],
        think: false,
      });
      const name = reply.content.replace(/["“”*_#]/g, "").split("\n")[0].trim().replace(/[.!]+$/, "");
      if (name && name.length <= 40 && name.split(/\s+/).length <= 5) out.set(c, name);
    } catch {
      // The tag name stands.
    }
  }
  return out;
}

/** The full layout, from scratch; owner's region names carried over where a region survives. */
export async function buildMap(): Promise<{ laidOut: number }> {
  if (building) return { laidOut: 0 };
  building = true;
  try {
    const ids = await mappableIds();
    const prints = await fingerprints(ids);
    const positions = await layOut(prints.vectors);
    const cluster = regions(positions);
    const tagNames = await namesFromDetails(ids, cluster);

    // Owner names follow a region that mostly survives the re-layout.
    const old = await db.execute<{ item: number; cluster: number; custom: string | null }>(sql`
      select mp.media_item_id as item, mp.cluster, mc.custom_name as custom
      from map_points mp join map_clusters mc on mc.id = mp.cluster`);
    const oldMembers = new Map<number, { custom: string | null; items: Set<number> }>();
    for (const r of old.rows) {
      const entry = oldMembers.get(r.cluster) ?? { custom: r.custom, items: new Set<number>() };
      entry.items.add(r.item);
      oldMembers.set(r.cluster, entry);
    }
    const newMembers = new Map<number, Set<number>>();
    ids.forEach((id, i) => newMembers.set(cluster[i], (newMembers.get(cluster[i]) ?? new Set()).add(id)));
    const customFor = new Map<number, string>();
    for (const [c, items] of newMembers) {
      for (const prev of oldMembers.values()) {
        if (!prev.custom) continue;
        const shared = [...items].filter((id) => prev.items.has(id)).length;
        if (shared / (items.size + prev.items.size - shared) >= 0.5) customFor.set(c, prev.custom);
      }
    }

    await save(ids, positions, cluster, tagNames, customFor, prints.source);
    // Names from the model come after: slow, optional, and the map is usable without them.
    if (aiEnabled() && ids.length > 0) {
      void namesFromModel(ids, cluster, tagNames)
        .then(async (names) => {
          for (const [c, name] of names) await db.update(mapClusters).set({ name }).where(sql`${mapClusters.id} = ${c}`);
        })
        .catch(() => {});
    }
    return { laidOut: ids.length };
  } finally {
    building = false;
  }
}

async function save(
  ids: number[],
  positions: [number, number][],
  cluster: number[],
  names: Map<number, string>,
  customFor: Map<number, string>,
  source: "vectors" | "details",
) {
  const centres = new Map<number, { x: number; y: number; size: number }>();
  ids.forEach((_, i) => {
    const c = centres.get(cluster[i]) ?? { x: 0, y: 0, size: 0 };
    c.x += positions[i][0];
    c.y += positions[i][1];
    c.size += 1;
    centres.set(cluster[i], c);
  });
  await db.transaction(async (tx) => {
    await tx.delete(mapPoints);
    await tx.delete(mapClusters);
    for (let i = 0; i < ids.length; i += 1000) {
      await tx.insert(mapPoints).values(
        ids.slice(i, i + 1000).map((id, j) => ({
          mediaItemId: id,
          x: positions[i + j][0],
          y: positions[i + j][1],
          cluster: cluster[i + j],
        })),
      );
    }
    if (centres.size > 0) {
      await tx.insert(mapClusters).values(
        [...centres].map(([id, c]) => ({
          id,
          name: names.get(id) ?? "Uncharted",
          customName: customFor.get(id) ?? null,
          x: c.x / c.size,
          y: c.y / c.size,
          size: c.size,
        })),
      );
    }
    await tx
      .insert(mapMeta)
      .values({ id: 1, builtAt: new Date(), laidOut: ids.length, source })
      .onConflictDoUpdate({ target: mapMeta.id, set: { builtAt: new Date(), laidOut: ids.length, source } });
  });
}

/** New videos since the last layout, each placed among its nearest neighbours there. */
export async function placeNewcomers(): Promise<number> {
  const ids = await mappableIds();
  const { rows } = await db.execute<{ id: number; x: number; y: number; cluster: number }>(
    sql`select media_item_id as id, x, y, cluster from map_points`,
  );
  const placed = new Map(rows.map((r) => [r.id, r]));
  const newcomers = ids.filter((id) => !placed.has(id));
  if (newcomers.length === 0 || placed.size === 0) return 0;
  const prints = await fingerprints(ids);
  const vectorOf = new Map(prints.ids.map((id, i) => [id, prints.vectors[i]]));
  const anchors = ids.filter((id) => placed.has(id));
  const values: { mediaItemId: number; x: number; y: number; cluster: number }[] = [];
  for (const id of newcomers) {
    const v = vectorOf.get(id)!;
    const near = anchors
      .map((a) => ({ a, d: cosineDistance(v, vectorOf.get(a)!) }))
      .sort((p, q) => p.d - q.d)
      .slice(0, NEIGHBOURS)
      .map(({ a }) => placed.get(a)!);
    const votes = new Map<number, number>();
    for (const p of near) votes.set(p.cluster, (votes.get(p.cluster) ?? 0) + 1);
    const cluster = [...votes.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0];
    // A little apart from its neighbours, the same way every time.
    const angle = ((id * 2654435761) >>> 0) / 4294967296 * 2 * Math.PI;
    values.push({
      mediaItemId: id,
      x: near.reduce((s, p) => s + p.x, 0) / near.length + Math.cos(angle) * 6,
      y: near.reduce((s, p) => s + p.y, 0) / near.length + Math.sin(angle) * 6,
      cluster,
    });
  }
  for (let i = 0; i < values.length; i += 1000) {
    await db.insert(mapPoints).values(values.slice(i, i + 1000)).onConflictDoNothing();
  }
  await db.execute(sql`
    update map_clusters mc set size = sub.n from (select cluster, count(*)::int as n from map_points group by 1) sub
    where sub.cluster = mc.id`);
  return values.length;
}

/** One background check: lay out in full when due, otherwise place what's new. */
export async function runMapPass(): Promise<"built" | "placed" | "nothing" | "busy"> {
  if (building) return "busy";
  if (await busyReason()) return "busy";
  const [meta] = await db.select().from(mapMeta);
  const ids = await mappableIds();
  if (ids.length === 0) return "nothing";
  if (!meta) {
    await buildMap();
    return "built";
  }
  const { rows } = await db.execute<{ n: number }>(sql`select count(*)::int as n from map_points`);
  const newcomers = ids.length - Math.min(ids.length, rows[0]?.n ?? 0);
  const stale = Date.now() - new Date(meta.builtAt).getTime() > RELAYOUT_AFTER_MS;
  const vectorsArrived = meta.source === "details" && (await fingerprints(ids)).source === "vectors";
  if (vectorsArrived || (newcomers > 0 && (newcomers > meta.laidOut * NEWCOMER_SHARE || stale))) {
    await buildMap();
    return "built";
  }
  if (newcomers > 0) {
    await placeNewcomers();
    return "placed";
  }
  return "nothing";
}

/** Starts the background checks: a first a few minutes after boot, then every half hour. */
export function enableMapQueue(): void {
  const tick = () => void runMapPass().catch((error) => console.error("Library map:", error));
  setTimeout(tick, FIRST_CHECK_MS).unref();
  setInterval(tick, CHECK_EVERY_MS).unref();
}
