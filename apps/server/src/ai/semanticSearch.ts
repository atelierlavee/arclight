// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "../db/client.js";
import { mediaItemEmbeddings, mediaItems } from "../db/schema.js";
import { visibleItems } from "../library/visibility.js";
import { EMBED_MODEL, embed } from "./ollama.js";
import { DOCUMENT_PREFIX, sceneTexts } from "./sceneText.js";
import { vectorsReady } from "./vectorStore.js";

/**
 * Hybrid search: two searches over the same sentences (ai/sceneText.ts),
 * merged.
 *
 * - By meaning: the query goes onto the same map as the videos and the
 *   nearest win, whether or not they share a word with it. Good at
 *   descriptions ("with her boyfriend on vacation"), weak on short
 *   keyword-like queries, where a small model confuses spelling with meaning
 *   ("black" lands near "blind").
 * - By words: Postgres full-text search, every word of the query present
 *   (loosely: "black" also matches "Blacked"). Exact on names and keywords,
 *   blind to meaning.
 *
 * Each covers the other's weak side. They are merged by Reciprocal Rank
 * Fusion: only ranks count, so the two lists' incomparable scores never
 * need converting, and being high in both beats being first in one.
 */

/**
 * nomic-embed-text was trained on query/document pairs: videos are stored as
 * "search_document: …", searches embedded as "search_query: …".
 */
const QUERY_PREFIX = "search_query: ";

/**
 * Every video is *some* distance from any text, so a result found only by
 * meaning needs a floor. Measured on a real library: descriptions of actual
 * scenes put their best match at 0.59–0.77, while unrelated text (a budget
 * meeting, a bicycle repair, keyboard mash) never passed 0.53. Re-measure if
 * the embedding model changes. A word match needs no floor: it is evidence
 * of its own.
 */
const MIN_SIMILARITY = 0.56;

/**
 * How far below the best match a meaning-only result may fall. One strong hit
 * is often followed by a long tail of barely-related ones; this keeps it out.
 */
const MAX_BEHIND_BEST = 0.06;

/**
 * RRF's damping constant: 60 is the value from the paper that introduced it
 * and what most search engines use. Larger flattens the gap between ranks.
 */
const RRF_K = 60;

/** How deep each list is read before merging. */
const CANDIDATES = 50;

export const MEANING_LIMIT = 5;

export type MeaningHit = {
  id: number;
  title: string;
  description: string | null;
  thumbnailFile: string | null;
  thumbnailPositionX: number;
  thumbnailPositionY: number;
  thumbnailScale: number;
  tileShape: string | null;
  releaseDate: string | null;
  /** Cosine similarity to the query, 0–1: higher is closer in meaning. */
  similarity: number;
};

export async function searchByMeaning(query: string, profile: number): Promise<MeaningHit[]> {
  // No pgvector, no vectors to search (ai/vectorStore.ts).
  if (!vectorsReady()) return [];
  const [vector] = await embed([QUERY_PREFIX + query]);
  // pgvector reads a vector from its text form, "[0.1,0.2,…]" — which is
  // exactly what JSON.stringify makes of an array of numbers.
  const target = sql`${JSON.stringify(vector)}::vector`;
  const similarity = sql<number>`(1 - (${mediaItemEmbeddings.embedding} <=> ${target}))::float8`;

  // Both searches run over the same videos: embedded with the current model,
  // and visible to this profile — no inbox, hidden or missing videos, and
  // nothing at all for the decoy.
  const searchable = and(eq(mediaItemEmbeddings.model, EMBED_MODEL), visibleItems(profile));

  const byMeaning = await db
    .select({ id: mediaItems.id, similarity })
    .from(mediaItemEmbeddings)
    .innerJoin(mediaItems, eq(mediaItems.id, mediaItemEmbeddings.mediaItemId))
    .where(searchable)
    .orderBy(sql`${mediaItemEmbeddings.embedding} <=> ${target}`)
    .limit(CANDIDATES);

  const byWords = await wordMatches(query, searchable);

  // Reciprocal Rank Fusion: 1/(k + rank) from each list a video is in.
  const meaningRank = new Map(byMeaning.map((r, i) => [r.id, i + 1]));
  const wordRank = new Map(byWords.map((id, i) => [id, i + 1]));
  const similarityOf = new Map(byMeaning.map((r) => [r.id, r.similarity]));
  const best = byMeaning[0]?.similarity ?? 0;

  const fused = [...new Set([...meaningRank.keys(), ...wordRank.keys()])]
    .filter((id) => {
      if (wordRank.has(id)) return true;
      const s = similarityOf.get(id) ?? 0;
      return s >= MIN_SIMILARITY && s >= best - MAX_BEHIND_BEST;
    })
    .map((id) => ({
      id,
      score:
        (meaningRank.has(id) ? 1 / (RRF_K + meaningRank.get(id)!) : 0) +
        (wordRank.has(id) ? 1 / (RRF_K + wordRank.get(id)!) : 0),
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, MEANING_LIMIT);
  if (fused.length === 0) return [];

  const rows = await db
    .select({
      id: mediaItems.id,
      title: mediaItems.title,
      description: mediaItems.description,
      thumbnailFile: mediaItems.thumbnailFile,
      thumbnailPositionX: mediaItems.thumbnailPositionX,
      thumbnailPositionY: mediaItems.thumbnailPositionY,
      thumbnailScale: mediaItems.thumbnailScale,
      tileShape: mediaItems.tileShape,
      releaseDate: mediaItems.releaseDate,
      similarity,
    })
    .from(mediaItemEmbeddings)
    .innerJoin(mediaItems, eq(mediaItems.id, mediaItemEmbeddings.mediaItemId))
    .where(inArray(mediaItems.id, fused.map((f) => f.id)));
  const byId = new Map(rows.map((r) => [r.id, r]));
  return fused.flatMap((f) => byId.get(f.id) ?? []);
}

/**
 * The videos whose sentence contains every word of the query, best first.
 *
 * Reads the very sentences the vectors were made from, so the two searches
 * judge the same text. They are rebuilt per search rather than stored: a few
 * queries for a library of hundreds. A much larger library would want them
 * kept as a tsvector column, indexed, beside the embedding.
 */
async function wordMatches(query: string, searchable: ReturnType<typeof and>): Promise<number[]> {
  const visible = await db
    .select({ id: mediaItemEmbeddings.mediaItemId })
    .from(mediaItemEmbeddings)
    .innerJoin(mediaItems, eq(mediaItems.id, mediaItemEmbeddings.mediaItemId))
    .where(searchable);
  const texts = await sceneTexts(visible.map((v) => v.id));
  if (texts.size === 0) return [];

  // As one JSON value: drizzle would spread an array into one parameter per
  // element. 'english' stems words, so "black" also matches "Blacked";
  // plainto_tsquery treats the query as plain words, never as syntax.
  // The model's task prefix is for the model only: left in, a search for
  // "document" would match every video.
  const docs = JSON.stringify(
    [...texts].map(([id, doc]) => ({ id, doc: doc.replace(DOCUMENT_PREFIX, "") })),
  );
  const result = await db.execute<{ id: number }>(sql`
    select t.id
    from jsonb_to_recordset(${docs}::jsonb) as t(id int, doc text),
         plainto_tsquery('english', ${query}) as q
    where to_tsvector('english', t.doc) @@ q
    order by ts_rank_cd(to_tsvector('english', t.doc), q) desc
    limit ${CANDIDATES}
  `);
  return result.rows.map((r) => Number(r.id));
}
