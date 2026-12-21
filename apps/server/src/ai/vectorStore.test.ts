// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { sql } from "drizzle-orm";
import { resetDatabase, signIn, testApp } from "../test/harness.js";
import { linkPerformer, makeItem, makeLibrary, makePerformer } from "../test/fixtures.js";
import { db } from "../db/client.js";
import { mediaItemEmbeddings } from "../db/schema.js";
import { EMBED_MODEL } from "./ollama.js";
import { ensureVectorStore, setVectorsReadyForTest, vectorsReady } from "./vectorStore.js";

/**
 * A Postgres without pgvector must still run the app, with the vector
 * features off. The test database has pgvector, so "without" is simulated
 * by setVectorsReadyForTest(false), which is what ensureVectorStore() leaves
 * behind on such a server.
 */
const embedCalls = vi.hoisted(() => ({ count: 0 }));

vi.mock("./ollama.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("./ollama.js")>();
  return {
    ...real,
    embed: async (texts: string[]) => {
      embedCalls.count++;
      return texts.map(() => Array.from({ length: 768 }, () => 0.01));
    },
  };
});

let app: FastifyInstance;
let cookie: string;
let libraryId: number;

beforeAll(async () => {
  app = await testApp();
});
beforeEach(async () => {
  await resetDatabase();
  cookie = await signIn();
  ({ libraryId } = await makeLibrary());
  embedCalls.count = 0;
  process.env.OLLAMA_URL = "http://127.0.0.1:1";
});
afterEach(() => {
  setVectorsReadyForTest(true);
  delete process.env.OLLAMA_URL;
});

/** A unit vector pointing along one axis: same axis, same meaning. */
const along = (axis: number) => JSON.stringify(Array.from({ length: 768 }, (_, i) => (i === axis ? 1 : 0)));

async function storeVector(itemId: number, axis: number) {
  await db.insert(mediaItemEmbeddings).values({
    mediaItemId: itemId,
    model: EMBED_MODEL,
    sourceHash: "x",
    embedding: sql`${along(axis)}::vector` as unknown as number[],
  });
}

describe("ensureVectorStore", () => {
  it("finds pgvector, keeps the table, and can run again", async () => {
    expect(await ensureVectorStore()).toBe(true);
    expect(await ensureVectorStore()).toBe(true);
    expect(vectorsReady()).toBe(true);
    const table = await db.execute(sql`select to_regclass('media_item_embeddings') as t`);
    expect(table.rows[0]?.t).toBe("media_item_embeddings");
  });
});

describe("without pgvector", () => {
  it("search by meaning returns nothing and never calls the model", async () => {
    setVectorsReadyForTest(false);
    const res = await app.inject({ method: "GET", url: "/api/search/meaning?q=beach+sunset", headers: { cookie } });
    expect(res.json()).toEqual({ items: [] });
    expect(embedCalls.count).toBe(0);
  });

  it("More like this falls back to the shared-performer rule", async () => {
    const performer = await makePerformer("Shared Performer");
    const seed = await makeItem(libraryId, { title: "Seed" });
    const sameCast = await makeItem(libraryId, { title: "Same Cast" });
    const sameMeaning = await makeItem(libraryId, { title: "Same Meaning" });
    await linkPerformer(seed, performer);
    await linkPerformer(sameCast, performer);
    await storeVector(seed, 0);
    await storeVector(sameMeaning, 0);

    const related = async () =>
      ((await app.inject({ method: "GET", url: `/api/media-items/${seed}/related`, headers: { cookie } })).json() as {
        items: { title: string }[];
      }).items.map((i) => i.title);

    expect(await related()).toEqual(["Same Meaning"]);
    setVectorsReadyForTest(false);
    expect(await related()).toEqual(["Same Cast"]);
  });
});
