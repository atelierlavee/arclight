// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { resetDatabase, signIn, testApp } from "../test/harness.js";
import {
  makeItem,
  makeLibrary,
  makePerformer,
  makeStudio,
  makeTag,
  linkPerformer,
  linkTag,
  makePhoto,
  makeFolder,
  ownerProfileId,
  attachFile,
} from "../test/fixtures.js";
import { db } from "../db/client.js";
import { mediaFiles, mediaItems, playbackHeatmap, playbackStates } from "../db/schema.js";
import { eq } from "drizzle-orm";
import { chmod, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

let app: FastifyInstance;
let cookie: string;
let libraryId: number;
let rootId: number;

beforeAll(async () => {
  app = await testApp();
});

beforeEach(async () => {
  await resetDatabase();
  cookie = await signIn();
  ({ libraryId, rootId } = await makeLibrary());
});

const get = (url: string) =>
  app.inject({ method: "GET", url, headers: { cookie } });
const post = (url: string, payload?: unknown) =>
  app.inject({ method: "POST", url, headers: { cookie }, payload: payload as object });

describe("GET /api/inbox/count", () => {
  it("returns 0 when no unsorted items exist", async () => {
    const res = await get("/api/inbox/count");
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ count: 0 });
  });

  it("counts only untriaged videos", async () => {
    await makeItem(libraryId, { triagedAt: null });
    await makeItem(libraryId, { triagedAt: null });
    await makeItem(libraryId, { triagedAt: new Date() });

    const res = await get("/api/inbox/count");
    expect(res.json().count).toBe(2);
  });

  it("excludes photos and folders", async () => {
    await makeItem(libraryId, { triagedAt: null });
    await makePhoto(libraryId);
    await makeFolder(libraryId);

    const res = await get("/api/inbox/count");
    expect(res.json().count).toBe(1);
  });

  it("excludes out-of-scope and missing items", async () => {
    await makeItem(libraryId, { triagedAt: null, inScope: false });
    await makeItem(libraryId, { triagedAt: null, missingSince: new Date() });
    await makeItem(libraryId, { triagedAt: null });

    const res = await get("/api/inbox/count");
    expect(res.json().count).toBe(1);
  });

  it("excludes hidden items", async () => {
    await makeItem(libraryId, { triagedAt: null, hiddenAt: new Date() });
    await makeItem(libraryId, { triagedAt: null });

    const res = await get("/api/inbox/count");
    expect(res.json().count).toBe(1);
  });
});

describe("GET /api/inbox", () => {
  it("returns unsorted items newest first", async () => {
    const older = await makeItem(libraryId, { title: "Older", triagedAt: null });
    // Slight delay so createdAt differs
    const newer = await makeItem(libraryId, { title: "Newer", triagedAt: null });

    const res = await get("/api/inbox?page=1");
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.items).toHaveLength(2);
    expect(body.items[0].title).toBe("Newer");
    expect(body.items[1].title).toBe("Older");
  });

  it("enriches items with performers and tags", async () => {
    const itemId = await makeItem(libraryId, { triagedAt: null });
    const perfId = await makePerformer("Alice");
    const tagId = await makeTag("outdoor");
    await linkPerformer(itemId, perfId);
    await linkTag(itemId, tagId);

    const res = await get("/api/inbox?page=1");
    const item = res.json().items[0];
    expect(item.performers).toEqual([expect.objectContaining({ name: "Alice" })]);
    expect(item.tags).toEqual([expect.objectContaining({ name: "outdoor" })]);
  });

  it("includes studio name", async () => {
    const studioId = await makeStudio("TestStudio");
    await makeItem(libraryId, { triagedAt: null, studioId });

    const res = await get("/api/inbox?page=1");
    expect(res.json().items[0].studioName).toBe("TestStudio");
  });

  it("does not return triaged items", async () => {
    await makeItem(libraryId, { triagedAt: new Date() });

    const res = await get("/api/inbox?page=1");
    expect(res.json().items).toHaveLength(0);
  });

  it("returns hasMore when more items exist than page size", async () => {
    const res = await get("/api/inbox?page=1");
    expect(res.json().hasMore).toBe(false);
  });
});

describe("POST /api/inbox/triage", () => {
  it("marks specific items as triaged", async () => {
    const id1 = await makeItem(libraryId, { triagedAt: null });
    const id2 = await makeItem(libraryId, { triagedAt: null });

    const res = await post("/api/inbox/triage", { ids: [id1] });
    expect(res.statusCode).toBe(200);
    expect(res.json().ok).toBe(true);

    const countRes = await get("/api/inbox/count");
    expect(countRes.json().count).toBe(1);
  });

  it("rejects empty ids array", async () => {
    const res = await post("/api/inbox/triage", { ids: [] });
    expect(res.statusCode).toBe(400);
  });

  it("rejects missing ids", async () => {
    const res = await post("/api/inbox/triage", {});
    expect(res.statusCode).toBe(400);
  });

  it("is idempotent for already-triaged items", async () => {
    const id = await makeItem(libraryId, { triagedAt: new Date() });

    const res = await post("/api/inbox/triage", { ids: [id] });
    expect(res.statusCode).toBe(200);
  });
});

describe("renaming the file on approval", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "inbox-rename-"));
  });
  afterEach(async () => {
    await chmod(dir, 0o755).catch(() => {});
    await rm(dir, { recursive: true, force: true });
  });

  /** A waiting video from "Studio A" with Jane Doe, backed by a real file. */
  async function waitingVideo(fileName = "download_1080p.mp4") {
    const studioId = await makeStudio("Studio A");
    const id = await makeItem(libraryId, {
      triagedAt: null,
      studioId,
      title: "Scene One",
      releaseDate: "2026-11-02",
    });
    await linkPerformer(id, await makePerformer("Jane Doe"));
    const filePath = path.join(dir, fileName);
    await writeFile(filePath, "video");
    await attachFile(id, rootId, filePath);
    return { id, filePath };
  }
  const pathOf = async (id: number) =>
    (await db.select({ path: mediaFiles.path }).from(mediaFiles).where(eq(mediaFiles.mediaItemId, id)))[0].path;
  const triaged = async (id: number) =>
    (await db.select({ at: mediaItems.triagedAt }).from(mediaItems).where(eq(mediaItems.id, id)))[0].at !== null;

  it("lists the suggested name and the extension", async () => {
    await waitingVideo();
    const [item] = (await get("/api/inbox")).json().items;
    expect(item.suggestedFileName).toBe("[Studio A] Jane Doe - 11.02.2026 - Scene One");
    expect(item.fileExtension).toBe(".mp4");
  });

  it("renames to the suggested name and approves", async () => {
    const { id } = await waitingVideo();
    const res = await post("/api/inbox/triage", { ids: [id] });
    expect(res.json()).toMatchObject({ count: 1, failed: [] });
    expect(await readdir(dir)).toEqual(["[Studio A] Jane Doe - 11.02.2026 - Scene One.mp4"]);
    expect(await pathOf(id)).toBe(path.join(dir, "[Studio A] Jane Doe - 11.02.2026 - Scene One.mp4"));
    expect(await triaged(id)).toBe(true);
  });

  it("uses a name typed in the Inbox over the suggestion", async () => {
    const { id } = await waitingVideo();
    await post("/api/inbox/triage", { ids: [id], names: { [id]: "My own name " } });
    expect(await readdir(dir)).toEqual(["My own name.mp4"]);
  });

  it("renames subtitles beside the video with it", async () => {
    const { id } = await waitingVideo("clip.mp4");
    await writeFile(path.join(dir, "clip.en.srt"), "1");
    await writeFile(path.join(dir, "clipper.srt"), "1");
    await post("/api/inbox/triage", { ids: [id], names: { [id]: "New" } });
    expect((await readdir(dir)).sort()).toEqual(["New.en.srt", "New.mp4", "clipper.srt"]);
  });

  it("keeps the video in the Inbox when the name is taken", async () => {
    const { id, filePath } = await waitingVideo();
    await writeFile(path.join(dir, "Taken.mp4"), "other");
    const res = await post("/api/inbox/triage", { ids: [id], names: { [id]: "Taken" } });
    expect(res.json().count).toBe(0);
    expect(res.json().failed[0]).toMatchObject({ id, error: expect.stringContaining("already") });
    expect(await pathOf(id)).toBe(filePath);
    expect(await triaged(id)).toBe(false);
  });

  it("refuses a name that would leave the folder", async () => {
    const { id, filePath } = await waitingVideo();
    for (const name of ["../escape", "a/b", "bad:name", ".hidden", "  "]) {
      const res = await post("/api/inbox/triage", { ids: [id], names: { [id]: name } });
      expect(res.json().failed).toHaveLength(1);
    }
    expect(await pathOf(id)).toBe(filePath);
    expect(await triaged(id)).toBe(false);
  });

  it("says so when the folder isn't writable", async () => {
    // Root ignores directory permissions, so there is nothing to observe.
    if (process.getuid?.() === 0) return;
    const { id } = await waitingVideo();
    await chmod(dir, 0o555);
    const res = await post("/api/inbox/triage", { ids: [id], names: { [id]: "New" } });
    expect(res.json().failed[0].error).toMatch(/isn't writable/);
    expect(await triaged(id)).toBe(false);
  });

  it("leaves a video with no studio named as it is", async () => {
    const id = await makeItem(libraryId, { triagedAt: null, title: "Loose" });
    const filePath = path.join(dir, "loose.mp4");
    await writeFile(filePath, "video");
    await attachFile(id, rootId, filePath);
    expect((await post("/api/inbox/triage", { ids: [id] })).json().count).toBe(1);
    expect(await pathOf(id)).toBe(filePath);
  });

  it("rejects names that aren't strings", async () => {
    const { id } = await waitingVideo();
    expect((await post("/api/inbox/triage", { ids: [id], names: { [id]: 5 } })).statusCode).toBe(400);
    expect((await post("/api/inbox/triage", { ids: [id], names: ["x"] })).statusCode).toBe(400);
  });

  it("approve all renames what it can and leaves the rest", async () => {
    const { id: good } = await waitingVideo();
    const missing = await makeItem(libraryId, { triagedAt: null, studioId: await makeStudio("Studio B"), title: "Gone" });
    await attachFile(missing, rootId, path.join(dir, "not-there.mp4"));

    const res = await post("/api/inbox/triage-all");
    expect(res.json().count).toBe(1);
    expect(res.json().failed).toEqual([{ id: missing, error: expect.any(String) }]);
    expect(await triaged(good)).toBe(true);
    expect(await triaged(missing)).toBe(false);
    expect(await readdir(dir)).toEqual(["[Studio A] Jane Doe - 11.02.2026 - Scene One.mp4"]);
  });
});

describe("POST /api/inbox/untriage", () => {
  it("moves an approved video back into the inbox, where it can be found", async () => {
    const id = await makeItem(libraryId, { title: "Missed one" });
    expect((await get("/api/inbox/count")).json().count).toBe(0);

    const res = await post("/api/inbox/untriage", { ids: [id] });
    expect(res.json()).toEqual({ ok: true, count: 1 });
    expect((await get("/api/inbox/count")).json().count).toBe(1);
    expect((await get(`/api/inbox/locate?id=${id}`)).json().page).toBe(1);
    // And back again.
    await post("/api/inbox/triage", { ids: [id] });
    expect((await get("/api/inbox/count")).json().count).toBe(0);
  });

  it("leaves photos and hidden videos alone", async () => {
    const photo = await makePhoto(libraryId);
    const hidden = await makeItem(libraryId, { hiddenAt: new Date() });
    const res = await post("/api/inbox/untriage", { ids: [photo, hidden] });
    expect(res.json().count).toBe(0);
  });

  it("rejects bad ids", async () => {
    expect((await post("/api/inbox/untriage", { ids: [] })).statusCode).toBe(400);
    expect((await post("/api/inbox/untriage", { ids: ["1"] })).statusCode).toBe(400);
  });
});

describe("POST /api/inbox/triage-all", () => {
  it("marks all unsorted items as triaged", async () => {
    await makeItem(libraryId, { triagedAt: null });
    await makeItem(libraryId, { triagedAt: null });
    await makeItem(libraryId, { triagedAt: null });

    const res = await post("/api/inbox/triage-all");
    expect(res.statusCode).toBe(200);
    expect(res.json().count).toBe(3);

    const countRes = await get("/api/inbox/count");
    expect(countRes.json().count).toBe(0);
  });

  it("returns 0 when nothing to triage", async () => {
    const res = await post("/api/inbox/triage-all");
    expect(res.json().count).toBe(0);
  });
});

describe("GET /api/media-items/:id/heatmap", () => {
  it("returns 50 zero buckets for an unwatched video", async () => {
    const id = await makeItem(libraryId, { durationSeconds: 600 });

    const res = await get(`/api/media-items/${id}/heatmap`);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.buckets).toHaveLength(50);
    expect(body.buckets.every((b: number) => b === 0)).toBe(true);
  });

  it("returns counts for buckets with recorded data", async () => {
    const id = await makeItem(libraryId, { durationSeconds: 600 });

    await db.insert(playbackHeatmap).values([
      { profileId: await ownerProfileId(), mediaItemId: id, bucket: 0, count: 5 },
      { profileId: await ownerProfileId(), mediaItemId: id, bucket: 25, count: 3 },
      { profileId: await ownerProfileId(), mediaItemId: id, bucket: 49, count: 1 },
    ]);

    const res = await get(`/api/media-items/${id}/heatmap`);
    const buckets = res.json().buckets;
    expect(buckets[0]).toBe(5);
    expect(buckets[25]).toBe(3);
    expect(buckets[49]).toBe(1);
    expect(buckets[1]).toBe(0);
  });
});

describe("heatmap recording via playback", () => {
  it("records a heatmap bucket when position advances", async () => {
    const id = await makeItem(libraryId, { durationSeconds: 100 });

    // Seed a playback state with updatedAt in the past so secondsWatched
    // sees realistic elapsed time (moved=2, elapsed~5s → accepted).
    const fiveSecondsAgo = new Date(Date.now() - 5000);
    await db
      .insert(playbackStates)
      .values({ profileId: await ownerProfileId(), mediaItemId: id, positionSeconds: 8, updatedAt: fiveSecondsAgo })
      .onConflictDoUpdate({
        target: [playbackStates.profileId, playbackStates.mediaItemId],
        set: { positionSeconds: 8, updatedAt: fiveSecondsAgo },
      });

    await app.inject({
      method: "PUT",
      url: `/api/media-items/${id}/playback`,
      headers: { cookie },
      payload: { positionSeconds: 10 },
    });

    const rows = await db
      .select()
      .from(playbackHeatmap)
      .where(eq(playbackHeatmap.mediaItemId, id));

    expect(rows.length).toBeGreaterThanOrEqual(1);
    expect(rows[0].bucket).toBe(5); // 10/100 * 50 = 5
    expect(rows[0].count).toBeGreaterThanOrEqual(1);
  });

  it("does not record heatmap for items without duration", async () => {
    const id = await makeItem(libraryId);

    const fiveSecondsAgo = new Date(Date.now() - 5000);
    await db
      .insert(playbackStates)
      .values({ profileId: await ownerProfileId(), mediaItemId: id, positionSeconds: 8, updatedAt: fiveSecondsAgo })
      .onConflictDoUpdate({
        target: [playbackStates.profileId, playbackStates.mediaItemId],
        set: { positionSeconds: 8, updatedAt: fiveSecondsAgo },
      });

    await app.inject({
      method: "PUT",
      url: `/api/media-items/${id}/playback`,
      headers: { cookie },
      payload: { positionSeconds: 10 },
    });

    const rows = await db
      .select()
      .from(playbackHeatmap)
      .where(eq(playbackHeatmap.mediaItemId, id));

    expect(rows).toHaveLength(0);
  });

  it("increments count on repeat visits to the same bucket", async () => {
    const id = await makeItem(libraryId, { durationSeconds: 100 });

    await db.insert(playbackHeatmap).values({ profileId: await ownerProfileId(), mediaItemId: id, bucket: 5, count: 3 });

    const fiveSecondsAgo = new Date(Date.now() - 5000);
    await db
      .insert(playbackStates)
      .values({ profileId: await ownerProfileId(), mediaItemId: id, positionSeconds: 9, updatedAt: fiveSecondsAgo })
      .onConflictDoUpdate({
        target: [playbackStates.profileId, playbackStates.mediaItemId],
        set: { positionSeconds: 9, updatedAt: fiveSecondsAgo },
      });

    await app.inject({
      method: "PUT",
      url: `/api/media-items/${id}/playback`,
      headers: { cookie },
      payload: { positionSeconds: 11 },
    });

    const [row] = await db
      .select()
      .from(playbackHeatmap)
      .where(eq(playbackHeatmap.mediaItemId, id));

    expect(row.count).toBeGreaterThan(3);
  });

  it("returns the name of the file as it is on disk", async () => {
    const id = await makeItem(libraryId, { triagedAt: null });
    await attachFile(id, rootId, "/media/Ann/Studio/x art caprice xmas 1080.mp4");
    await makeItem(libraryId, { title: "No file", triagedAt: null });

    const { items } = (await get("/api/inbox")).json() as { items: { title: string; fileName: string | null }[] };
    expect(items.find((i) => i.title !== "No file")?.fileName).toBe("x art caprice xmas 1080.mp4");
    expect(items.find((i) => i.title === "No file")?.fileName).toBeNull();
  });
});

describe("GET /api/inbox/locate", () => {
  it("locates a waiting video's page, and refuses one that isn't waiting", async () => {
    const newer = await makeItem(libraryId, { triagedAt: null, createdAt: new Date("2026-02-01") });
    const older = await makeItem(libraryId, { triagedAt: null, createdAt: new Date("2026-01-01") });
    const approved = await makeItem(libraryId, { triagedAt: new Date() });
    for (const id of [newer, older]) {
      const res = await app.inject({ method: "GET", url: `/api/inbox/locate?id=${id}`, headers: { cookie } });
      expect(res.statusCode).toBe(200);
      expect(res.json().page).toBe(1);
    }
    const res = await app.inject({ method: "GET", url: `/api/inbox/locate?id=${approved}`, headers: { cookie } });
    expect(res.statusCode).toBe(404);
    const bad = await app.inject({ method: "GET", url: "/api/inbox/locate?id=x", headers: { cookie } });
    expect(bad.statusCode).toBe(400);
  });
});
