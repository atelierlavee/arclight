// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import OpenAI from "openai";

/**
 * The one place the server talks to an AI model.
 *
 * Ollama runs the models on this Mac and speaks the same API as OpenAI at
 * /v1, so the official openai package works against it unchanged: switching
 * to another provider would only mean a different base URL. Nothing leaves
 * the machine while it points at Ollama.
 *
 * Opt-in like StashDB: nothing here does anything until OLLAMA_URL is set,
 * and every AI feature checks aiEnabled() first, so without it the app
 * behaves exactly as it did before AI existed.
 */

/** The embedding model, and how many numbers it returns per text. */
export const EMBED_MODEL = process.env.AI_EMBED_MODEL?.trim() || "nomic-embed-text";
export const EMBED_DIMENSIONS = 768;

function baseUrl(): string | null {
  const url = process.env.OLLAMA_URL?.trim();
  return url ? url.replace(/\/+$/, "") : null;
}

export function aiEnabled(): boolean {
  return baseUrl() !== null;
}

let client: OpenAI | null = null;

/** The shared client. Later steps use it for chat and tool calling too. */
export function aiClient(): OpenAI {
  const base = baseUrl();
  if (!base) throw new Error("AI is off: OLLAMA_URL is not set");
  client ??= new OpenAI({
    baseURL: `${base}/v1`,
    // Ollama ignores the key, but the package refuses to start without one.
    apiKey: "ollama",
    // A model loading for the first time can take a while; one that never
    // answers should not hang the queue for ever.
    timeout: 120_000,
    maxRetries: 1,
  });
  return client;
}

/**
 * Turns each text into a vector: a list of EMBED_DIMENSIONS numbers whose
 * direction stands for its meaning. Similar texts get vectors pointing the
 * same way, which is all "More like this" needs.
 *
 * Several texts go in one request: far faster than one call each.
 */
export async function embed(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];

  const res = await aiClient().embeddings.create({
    model: EMBED_MODEL,
    input: texts,
    // Plain numbers. The package otherwise asks for a compact base64 form,
    // which not every OpenAI-compatible server returns.
    encoding_format: "float",
  });

  // Each result says which input it belongs to; sorted so vectors line up
  // with texts whatever order they arrive in.
  const vectors = [...res.data].sort((a, b) => a.index - b.index).map((d) => d.embedding);

  // Checked rather than trusted: a different model configured by mistake
  // returns a different size, which the vector(768) column would reject
  // anyway, but with a far less helpful message.
  if (vectors.length !== texts.length) {
    throw new Error("The model returned a different number of vectors than texts sent");
  }
  for (const v of vectors) {
    if (v.length !== EMBED_DIMENSIONS) {
      throw new Error(
        `${EMBED_MODEL} returned ${v.length} numbers; the database expects ${EMBED_DIMENSIONS}`,
      );
    }
  }
  return vectors;
}
