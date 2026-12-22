// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { sql } from "drizzle-orm";
import { db } from "../../db/client.js";
import { escapeLike } from "../../api/mediaItemQueries.js";

/**
 * The retrieval half of Ask: what the person typed ("riley", "blonds",
 * "vixen") turned into names that really exist in the library, before any
 * filter is built from them.
 *
 * A small model spells names the way the person did, and the browse filters
 * match names exactly, so without this a typo is simply "nothing found".
 * Exact (case-insensitive) first, then whole-word containment ("Riley" →
 * "Riley Reid"), then trigram similarity for misspellings — pg_trgm is
 * already installed for the browse indexes (migration 0068).
 */

export type NameKind = "performer" | "tag" | "studio";

const TABLES: Record<NameKind, string> = { performer: "performers", tag: "tags", studio: "studios" };

/** Below this a trigram match is more likely a different name than a typo. */
const MIN_SIMILARITY = 0.35;

export type Resolved = { name: string; id: number } | null;

export async function resolveName(kind: NameKind, raw: string): Promise<Resolved> {
  const wanted = raw.trim().replace(/\s+/g, " ").slice(0, 100);
  if (!wanted) return null;
  // The table name comes from the fixed map above, never from input.
  const table = sql.raw(TABLES[kind]);
  // Whole words: padded with spaces on both sides, so "Riley" finds
  // "Riley Reid" but "Ril" doesn't. Escaped, because % and _ are LIKE
  // wildcards and legal in a name.
  const word = `% ${escapeLike(wanted.toLowerCase())} %`;
  // Archived performers are still real names; ranking prefers the closest,
  // then the shorter (an exact "Riley" beats "Riley Reid Jr"), then the id.
  const result = await db.execute<{ id: number; name: string }>(sql`
    select id, name from ${table}
    where lower(name) = lower(${wanted})
       or (' ' || lower(name) || ' ') like ${word}
       or similarity(lower(name), lower(${wanted})) >= ${MIN_SIMILARITY}
    order by
      (lower(name) = lower(${wanted})) desc,
      similarity(lower(name), lower(${wanted})) desc,
      length(name) asc,
      id asc
    limit 1
  `);
  const row = result.rows[0];
  return row ? { id: Number(row.id), name: row.name } : null;
}

/**
 * Resolves each name, keeping what was found and saying what wasn't, so the
 * model can tell the person "there's no performer called X" instead of
 * quietly dropping a condition.
 */
export async function resolveNames(
  kind: NameKind,
  raws: string[],
): Promise<{ found: { name: string; id: number }[]; missing: string[] }> {
  const found: { name: string; id: number }[] = [];
  const missing: string[] = [];
  for (const raw of raws) {
    const hit = await resolveName(kind, raw);
    if (hit && !found.some((f) => f.id === hit.id)) found.push(hit);
    else if (!hit) missing.push(raw);
  }
  return { found, missing };
}

/** A string or a list of strings from a tool call, as a clean list. */
export function nameList(value: unknown): string[] {
  const list = Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : [];
  return list
    .filter((v): v is string => typeof v === "string")
    .map((v) => v.trim())
    .filter(Boolean)
    .slice(0, 5);
}

/** Performers named in a question, at most this many. */
const MAX_MENTIONED = 3;

/**
 * The performers a question names, as the library spells them: "tell me
 * about little caprice" → Little Caprice. Whole words only, so "Ana" isn't
 * found inside "banana", and a longer name wins over one inside it.
 *
 * Told to the model with the question, so it looks the person up instead of
 * describing them from memory (ai/ask/agent.ts).
 */
export async function performersIn(message: string): Promise<{ id: number; name: string }[]> {
  const text = ` ${words(message)} `;
  if (text.trim().length < 3) return [];
  // Matched here rather than in SQL, so the question and the names go
  // through the same normalising: punctuation ("A.J. Applegate",
  // "Mary-Jane") and accents compare the same way whatever the database's
  // locale makes of lower() and regex classes. A few thousand short names
  // is a millisecond's work.
  const rows = await db.execute<{ id: number; name: string }>(sql`select id, name from performers`);
  const candidates = rows.rows
    .map((row) => ({ id: Number(row.id), name: row.name, words: words(row.name) }))
    .filter((p) => p.words.length >= 3 && text.includes(` ${p.words} `))
    .sort((a, b) => b.words.length - a.words.length || a.id - b.id);

  const found: { id: number; name: string; words: string }[] = [];
  for (const p of candidates) {
    // "Riley" inside an already found "Riley Reid" is the same mention.
    if (found.some((f) => ` ${f.words} `.includes(` ${p.words} `))) continue;
    found.push(p);
    if (found.length === MAX_MENTIONED) break;
  }
  return found.map(({ id, name }) => ({ id, name }));
}

/** Lower case, with everything but letters and digits turned into single spaces. */
export function words(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}
