// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { sql } from "drizzle-orm";
import { db } from "../db/client.js";

/**
 * Whether this Postgres can hold the video vectors (pgvector), and making
 * sure the table exists when it can.
 *
 * Docker's Postgres image ships pgvector; a Postgres without it (an older
 * Mac app build, a hand-installed server) must still run the app. Migrations
 * 0072 and 0073 therefore only create the extension and table when pgvector
 * is installed, and every feature that reads or writes vectors checks
 * vectorsReady() first: without pgvector they are simply off, as they are
 * without OLLAMA_URL. Ask still works; it only loses matching by meaning.
 *
 * Called once at boot, after the migrations. It also catches up a database
 * that skipped the table because pgvector arrived later (the Mac app
 * gaining it in an update): migrations never re-run, so this creates what
 * 0072/0073 would have.
 */

/**
 * True until ensureVectorStore() finds otherwise. Tests never call it, and
 * their Postgres has pgvector, so they see the vectors as before.
 */
let ready = true;

export function vectorsReady(): boolean {
  return ready;
}

/** Same statements as migrations 0073 and 0075, each safe to repeat. */
const CREATE_TABLE = [
  `CREATE TABLE IF NOT EXISTS "media_item_embeddings" (
    "media_item_id" integer PRIMARY KEY NOT NULL
      CONSTRAINT "media_item_embeddings_media_item_id_media_items_id_fk"
      REFERENCES "public"."media_items"("id") ON DELETE cascade ON UPDATE no action,
    "model" text NOT NULL,
    "source_hash" text NOT NULL,
    "embedding" vector(768) NOT NULL,
    "embedded_at" timestamp DEFAULT now() NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS "media_item_embeddings_hnsw_idx"
    ON "media_item_embeddings" USING hnsw ("embedding" vector_cosine_ops)`,
  // Visual search (migration 0075).
  `CREATE TABLE IF NOT EXISTS "photo_embeddings" (
    "media_item_id" integer PRIMARY KEY NOT NULL
      CONSTRAINT "photo_embeddings_media_item_id_media_items_id_fk"
      REFERENCES "public"."media_items"("id") ON DELETE cascade ON UPDATE no action,
    "model" text NOT NULL,
    "embedding" vector(512) NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS "video_frame_embeddings" (
    "id" serial PRIMARY KEY NOT NULL,
    "media_item_id" integer NOT NULL
      CONSTRAINT "video_frame_embeddings_media_item_id_media_items_id_fk"
      REFERENCES "public"."media_items"("id") ON DELETE cascade ON UPDATE no action,
    "at_seconds" integer NOT NULL,
    "model" text NOT NULL,
    "embedding" vector(512) NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS "photo_embeddings_hnsw_idx"
    ON "photo_embeddings" USING hnsw ("embedding" vector_cosine_ops)`,
  `CREATE INDEX IF NOT EXISTS "video_frame_embeddings_item_idx"
    ON "video_frame_embeddings" USING btree ("media_item_id")`,
  `CREATE INDEX IF NOT EXISTS "video_frame_embeddings_hnsw_idx"
    ON "video_frame_embeddings" USING hnsw ("embedding" vector_cosine_ops)`,
];

export async function ensureVectorStore(): Promise<boolean> {
  try {
    const available = await db.execute(
      sql`SELECT 1 FROM pg_available_extensions WHERE name = 'vector'`,
    );
    if (available.rows.length === 0) {
      ready = false;
      console.warn(
        "ai: pgvector isn't installed in this Postgres; search by meaning " +
          "and More like this by meaning are off (Ask still works)",
      );
      return false;
    }
    await db.execute(sql`CREATE EXTENSION IF NOT EXISTS vector`);
    for (const statement of CREATE_TABLE) await db.execute(sql.raw(statement));
    ready = true;
    return true;
  } catch (err) {
    // An extension the server lists but can't load (a broken install) lands
    // here: the app still starts, with the vector features off.
    ready = false;
    console.warn("ai: couldn't set up pgvector; vector features are off:", err);
    return false;
  }
}

/** For tests: pretend pgvector is missing (false) or back (true). */
export function setVectorsReadyForTest(value: boolean): void {
  ready = value;
}
