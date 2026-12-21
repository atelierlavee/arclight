// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { sql } from "drizzle-orm";
import { db } from "../db/client.js";
import { mediaItemEmbeddings } from "../db/schema.js";
import { aiEnabled, EMBED_MODEL, embed } from "./ollama.js";
import { embeddableVideoIds, hashText, sceneTexts } from "./sceneText.js";
import { vectorsReady } from "./vectorStore.js";

/**
 * Keeps every library video's vector in step with what the library knows
 * about it, in the background.
 *
 * Each pass rebuilds every video's sentence (a handful of queries, no model
 * involved), fingerprints it, and sends only the videos whose fingerprint or
 * model differs from what is stored. So a pass with nothing changed costs
 * milliseconds, and it can run as often as anything might have changed:
 *
 * - at boot, which fills the table the first time;
 * - shortly after any change made through the API (scheduleEmbedCheck) —
 *   approving from the inbox, a sync, an edit, renaming a tag. One hook for
 *   all of them rather than one per route, so a route added later cannot be
 *   forgotten; the fingerprint decides what actually needs doing;
 * - every half hour, for changes made by background jobs rather than requests.
 *
 * Nothing is stored about what's pending, like the artwork queue: "stale" is
 * just a fingerprint that doesn't match, so a restart loses nothing.
 */

/** Sentences per request to the model. */
const BATCH_SIZE = 16;
/** How long after a change to look: a burst of edits becomes one pass. */
const CHECK_DELAY_MS = 15_000;
const SAFETY_INTERVAL_MS = 30 * 60_000;

let enabled = false;
let running: Promise<void> | null = null;
let again = false;
let delayed: NodeJS.Timeout | null = null;

/** Turned on at boot when OLLAMA_URL is set. Off in tests. */
export function enableEmbedQueue(): void {
  if (!aiEnabled()) {
    console.info("ai: OLLAMA_URL is not set; embeddings are off");
    return;
  }
  // ensureVectorStore() already said why.
  if (!vectorsReady()) return;
  enabled = true;
  kickEmbedQueue();
  setInterval(kickEmbedQueue, SAFETY_INTERVAL_MS).unref();
}

/** Asks for a pass soon, folding a burst of changes into one. */
export function scheduleEmbedCheck(): void {
  if (!enabled) return;
  if (delayed) clearTimeout(delayed);
  delayed = setTimeout(() => {
    delayed = null;
    kickEmbedQueue();
  }, CHECK_DELAY_MS);
  delayed.unref();
}

/**
 * Starts a pass if none is running; if one is, asks it to look again when it
 * ends, so a change made mid-pass is never left for the next one.
 */
export function kickEmbedQueue(): void {
  if (!enabled) return;
  if (running) {
    again = true;
    return;
  }
  running = (async () => {
    do {
      again = false;
      try {
        await runEmbedPass();
      } catch (err) {
        // Most often Ollama not running. Nothing is lost: the next trigger
        // finds the same videos stale and tries them again.
        console.warn("ai: embedding pass failed:", err instanceof Error ? err.message : err);
      }
    } while (again);
  })().finally(() => {
    running = null;
  });
}

async function runEmbedPass(): Promise<void> {
  const texts = await sceneTexts(await embeddableVideoIds());

  const stored = await db
    .select({
      mediaItemId: mediaItemEmbeddings.mediaItemId,
      model: mediaItemEmbeddings.model,
      sourceHash: mediaItemEmbeddings.sourceHash,
    })
    .from(mediaItemEmbeddings);
  const storedById = new Map(stored.map((s) => [s.mediaItemId, s]));

  // Stale: never embedded, embedded by another model, or its facts changed.
  const stale: { id: number; text: string; hash: string }[] = [];
  for (const [id, text] of texts) {
    const hash = hashText(text);
    const have = storedById.get(id);
    if (!have || have.model !== EMBED_MODEL || have.sourceHash !== hash) {
      stale.push({ id, text, hash });
    }
  }
  if (stale.length === 0) return;

  const started = Date.now();
  for (let i = 0; i < stale.length; i += BATCH_SIZE) {
    const batch = stale.slice(i, i + BATCH_SIZE);
    const vectors = await embed(batch.map((b) => b.text));
    // Saved batch by batch, so a pass cut short keeps what it finished.
    await db
      .insert(mediaItemEmbeddings)
      .values(
        batch.map((b, j) => ({
          mediaItemId: b.id,
          model: EMBED_MODEL,
          sourceHash: b.hash,
          embedding: vectors[j],
        })),
      )
      .onConflictDoUpdate({
        target: mediaItemEmbeddings.mediaItemId,
        set: {
          model: sql`excluded.model`,
          sourceHash: sql`excluded.source_hash`,
          embedding: sql`excluded.embedding`,
          embeddedAt: sql`now()`,
        },
      });
  }
  console.info(
    `ai: embedded ${stale.length} video${stale.length === 1 ? "" : "s"} in ${Date.now() - started} ms`,
  );
}
