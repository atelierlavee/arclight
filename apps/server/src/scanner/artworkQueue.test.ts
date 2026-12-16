// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { rm, writeFile } from "node:fs/promises";
import { afterEach, describe, expect, it } from "vitest";
import { ensureCacheDirs } from "../media/cache.js";
import { markFailed } from "../media/failedArtwork.js";
import { posterPathFor } from "../media/poster.js";
import { previewPathFor } from "../media/preview.js";
import { missingArtwork, type ArtworkJob } from "./artworkQueue.js";

// Ids far from anything a real test database hands out, so the cache files
// written here can't be mistaken for another test's.
const job = (id: number): ArtworkJob => ({
  mediaItemId: 900_000 + id,
  path: `/nowhere/${id}.mp4`,
  contentHash: `hash-${id}`,
  durationSeconds: 60,
});

const written: string[] = [];
afterEach(async () => {
  await Promise.all(written.splice(0).map((p) => rm(p, { force: true })));
});

describe("missingArtwork", () => {
  it("leaves out what is cached or just failed, and keeps the rest in order", async () => {
    await ensureCacheDirs();
    const [cached, failed, todo, later] = [job(1), job(2), job(3), job(4)];
    const poster = posterPathFor(cached.mediaItemId, cached.contentHash);
    await writeFile(poster, "jpeg");
    written.push(poster);
    markFailed("poster", failed.mediaItemId, failed.contentHash);

    const missing = await missingArtwork([cached, failed, todo, later], "poster");
    expect(missing.map((j) => j.mediaItemId)).toEqual([todo.mediaItemId, later.mediaItemId]);
  });

  it("checks posters and previews separately", async () => {
    await ensureCacheDirs();
    const item = job(5);
    const poster = posterPathFor(item.mediaItemId, item.contentHash);
    await writeFile(poster, "jpeg");
    written.push(poster);

    expect(await missingArtwork([item], "poster")).toEqual([]);
    expect(await missingArtwork([item], "preview")).toEqual([item]);
    expect(previewPathFor(item.mediaItemId, item.contentHash)).not.toBe(poster);
  });
});
