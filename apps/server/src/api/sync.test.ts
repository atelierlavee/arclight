// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { mkdir, mkdtemp, readdir, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { desc, eq } from "drizzle-orm";
import { resetDatabase, signIn, testApp } from "../test/harness.js";
import {
  attachFile,
  linkPerformer,
  makeItem,
  makeLibraryAt,
  makePerformer,
  makePhoto,
  makeStudio,
} from "../test/fixtures.js";
import { db } from "../db/client.js";
import { mediaFiles, mediaItems, scanJobs } from "../db/schema.js";
import { isScanRunning } from "../scanner/pipeline.js";

let app: FastifyInstance;
let cookie: string;
let base: string;
let root: string;
let folder: string;
let libraryId: number;
let rootId: number;

const NAMED = "[Studio A] Jane Doe - 11.02.2026 - Scene One.mp4";

beforeAll(async () => {
  app = await testApp();
});

beforeEach(async () => {
  await resetDatabase();
  cookie = await signIn();
  base = await mkdtemp(path.join(tmpdir(), "sync-"));
  root = path.join(base, "Drive");
  folder = path.join(root, "Videos");
  await mkdir(folder, { recursive: true });
  ({ libraryId, rootId } = await makeLibraryAt(root));
});

afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

const get = (url: string) => app.inject({ method: "GET", url, headers: { cookie } });
const post = (url: string, payload?: unknown) =>
  app.inject({ method: "POST", url, headers: { cookie }, payload: payload as object });

async function settle(): Promise<void> {
  for (let i = 0; i < 400 && isScanRunning(); i++) await new Promise((r) => setTimeout(r, 50));
  if (isScanRunning()) throw new Error("scan did not finish");
}

/** A video from "Studio A" with Jane Doe, its file under an old name. */
async function video(opts: { approved?: boolean; fileName?: string } = {}) {
  const studioId = await makeStudio(`Studio A`);
  const id = await makeItem(libraryId, {
    triagedAt: opts.approved === false ? null : new Date(),
    studioId,
    title: "Scene One",
    releaseDate: "2026-11-02",
  });
  await linkPerformer(id, await makePerformer("Jane Doe"));
  const filePath = path.join(folder, opts.fileName ?? "old_name.mp4");
  await writeFile(filePath, "video");
  await attachFile(id, rootId, filePath);
  const [file] = await db.select().from(mediaFiles).where(eq(mediaFiles.mediaItemId, id));
  return { id, fileId: file.id, filePath };
}

const fileOf = async (fileId: number) =>
  (await db.select().from(mediaFiles).where(eq(mediaFiles.id, fileId)))[0];

/** Simulates unplugging the drive, and plugging it back in. */
const unplug = () => rename(root, `${root}.away`);
const plugIn = () => rename(`${root}.away`, root);

describe("GET /api/sync/plan", () => {
  it("lists an approved video whose name on disk is stale", async () => {
    const { fileId, id } = await video();
    const plan = (await get("/api/sync/plan")).json();
    expect(plan).toEqual({
      offline: 0,
      waiting: [],
      renames: [{ fileId, itemId: id, title: "Scene One", thumbnailFile: null, from: "old_name.mp4", to: NAMED, error: null }],
    });
  });

  it("skips inbox videos, photos, videos with no studio and names already right", async () => {
    await video({ approved: false });
    await makePhoto(libraryId);
    const loose = await makeItem(libraryId, { title: "Loose" });
    await writeFile(path.join(folder, "loose.mp4"), "v");
    await attachFile(loose, rootId, path.join(folder, "loose.mp4"));
    expect((await get("/api/sync/plan")).json().renames).toEqual([]);

    await resetDatabase();
    cookie = await signIn();
    ({ libraryId, rootId } = await makeLibraryAt(root));
    await video({ fileName: NAMED });
    expect((await get("/api/sync/plan")).json().renames).toEqual([]);
  });

  it("lists renames on an unplugged drive apart, as waiting", async () => {
    const { fileId, id } = await video();
    await unplug();
    expect((await get("/api/sync/plan")).json()).toEqual({
      offline: 1,
      renames: [],
      waiting: [{ fileId, itemId: id, title: "Scene One", thumbnailFile: null, from: "old_name.mp4", to: NAMED, error: null }],
    });
  });

  it("picks up a title edited after approval", async () => {
    const { id } = await video({ fileName: NAMED });
    await db.update(mediaItems).set({ title: "Better Title" }).where(eq(mediaItems.id, id));
    const [row] = (await get("/api/sync/plan")).json().renames;
    expect(row.to).toBe("[Studio A] Jane Doe - 11.02.2026 - Better Title.mp4");
  });

  it("is the owner's alone", async () => {
    const res = await app.inject({ method: "GET", url: "/api/sync/plan" });
    expect(res.statusCode).toBeGreaterThanOrEqual(400);
  });
});

describe("POST /api/sync", () => {
  it("renames before the walk, so nothing counts as moved or missing", async () => {
    const { fileId } = await video();
    await writeFile(path.join(folder, "old_name.en.srt"), "1");
    const res = await post("/api/sync", { renameIds: [fileId] });
    expect(res.statusCode).toBe(202);
    await settle();

    expect((await readdir(folder)).sort()).toEqual([
      "[Studio A] Jane Doe - 11.02.2026 - Scene One.en.srt",
      NAMED,
    ]);
    expect((await fileOf(fileId)).path).toBe(path.join(folder, NAMED));
    const [job] = await db.select().from(scanJobs).orderBy(desc(scanJobs.id)).limit(1);
    expect(job).toMatchObject({ status: "completed", itemsRenamed: 1, renamesFailed: 0, itemsMoved: 0, itemsMissing: 0 });
    expect((await get("/api/sync/plan")).json().renames).toEqual([]);
  });

  it("records a clash and goes on", async () => {
    const { fileId } = await video();
    await writeFile(path.join(folder, NAMED), "someone else");
    await post("/api/sync", { renameIds: [fileId] });
    await settle();
    const [job] = await db.select().from(scanJobs).orderBy(desc(scanJobs.id)).limit(1);
    expect(job).toMatchObject({ status: "completed", itemsRenamed: 0, renamesFailed: 1 });
    expect((await fileOf(fileId)).renameError).toMatch(/already/);
    const [row] = (await get("/api/sync/plan")).json().renames;
    expect(row.error).toMatch(/already/);
  });

  it("keeps a name, until the video's details change", async () => {
    const { id, fileId } = await video();
    await post("/api/sync", { keepIds: [fileId] });
    await settle();
    expect(await readdir(folder)).toEqual(["old_name.mp4"]);
    expect((await get("/api/sync/plan")).json().renames).toEqual([]);

    await linkPerformer(id, await makePerformer("Ann Lee"));
    const [row] = (await get("/api/sync/plan")).json().renames;
    expect(row.to).toBe("[Studio A] Jane Doe, Ann Lee - 11.02.2026 - Scene One.mp4");
  });

  it("rejects ids that aren't file ids", async () => {
    expect((await post("/api/sync", { renameIds: ["x"] })).statusCode).toBe(400);
    expect((await post("/api/sync", { keepIds: 3 })).statusCode).toBe(400);
  });
});

describe("approving in the Inbox with the drive unplugged", () => {
  it("approves the video and leaves the rename to Sync", async () => {
    const { id, fileId } = await video({ approved: false });
    await unplug();
    const res = await post("/api/inbox/triage", { ids: [id] });
    expect(res.json()).toMatchObject({ count: 1, failed: [] });
    expect((await get("/api/sync/plan")).json()).toMatchObject({ offline: 1, renames: [] });

    await plugIn();
    await post("/api/sync", { renameIds: [fileId] });
    await settle();
    expect(await readdir(folder)).toEqual([NAMED]);
  });

  it("remembers a typed name and Sync uses it", async () => {
    const { id, fileId } = await video({ approved: false });
    await unplug();
    await post("/api/inbox/triage", { ids: [id], names: { [id]: "My own name" } });
    await plugIn();
    const [row] = (await get("/api/sync/plan")).json().renames;
    expect(row.to).toBe("My own name.mp4");
    await post("/api/sync", { renameIds: [fileId] });
    await settle();
    expect(await readdir(folder)).toEqual(["My own name.mp4"]);
    expect((await get("/api/sync/plan")).json().renames).toEqual([]);
  });

  it("still fails when the drive is plugged in but the file is gone", async () => {
    const { id, filePath } = await video({ approved: false });
    await rm(filePath);
    const res = await post("/api/inbox/triage", { ids: [id] });
    expect(res.json().count).toBe(0);
    expect(res.json().failed).toHaveLength(1);
  });
});
