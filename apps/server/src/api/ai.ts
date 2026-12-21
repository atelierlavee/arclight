// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { type FastifyInstance } from "fastify";
import { profileId } from "../auth/profileContext.js";
import { aiEnabled } from "../ai/ollama.js";
import { searchByMeaning } from "../ai/semanticSearch.js";
import { fetchPerformersByItemIds, fetchSearchRowDetails } from "./mediaItemQueries.js";

/** Shorter than this, a query has too little meaning to place. */
const MIN_QUERY_LENGTH = 3;
/** Longer than any description someone types; keeps one request bounded. */
const MAX_QUERY_LENGTH = 500;

export async function aiRoutes(app: FastifyInstance): Promise<void> {
  /**
   * Spotlight's "By meaning" group: videos matching what the query
   * describes rather than the words in it (ai/semanticSearch.ts).
   *
   * With AI off, or the model unreachable, an empty list rather than an
   * error: the group simply doesn't appear, and the rest of Spotlight is
   * untouched. Same item shape as /api/search/suggestions, so the client
   * draws them with the same row.
   */
  app.get<{ Querystring: { q?: string } }>("/api/search/meaning", async (request) => {
    const query = request.query.q?.trim().slice(0, MAX_QUERY_LENGTH) ?? "";
    if (!aiEnabled() || query.length < MIN_QUERY_LENGTH) return { items: [] };

    let hits;
    try {
      hits = await searchByMeaning(query, profileId(request));
    } catch (err) {
      request.log.warn({ err }, "search by meaning failed");
      return { items: [] };
    }

    const performersByItemId = await fetchPerformersByItemIds(hits.map((h) => h.id));
    const detailsByItemId = await fetchSearchRowDetails(hits.map((h) => h.id));
    return {
      items: hits.map((hit) => ({
        ...hit,
        ...detailsByItemId.get(hit.id),
        performers: performersByItemId.get(hit.id) ?? [],
      })),
    };
  });
}
