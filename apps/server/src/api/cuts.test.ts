// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { resetDatabase, signIn, signInOtherProfile, testApp } from "../test/harness.js";
import { db } from "../db/client.js";
import { fireMarks, profileCuts } from "../db/schema.js";
import { makeItem, makeLibrary, ownerProfileId } from "../test/fixtures.js";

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
});

const get = (url: string, as = cookie) => app.inject({ method: "GET", url, headers: { cookie: as } });
const post = (url: string, payload: unknown, as = cookie) =>
  app.inject({ method: "POST", url, headers: { cookie: as }, payload: payload as object });
const put = (url: string, payload: unknown, as = cookie) =>
  app.inject({ method: "PUT", url, headers: { cookie: as }, payload: payload as object });
const del = (url: string, as = cookie) => app.inject({ method: "DELETE", url, headers: { cookie: as } });

const cut = (startSeconds: number, endSeconds: number) => ({ startSeconds, endSeconds });
const spans = (res: { json: () => { cuts: { startSeconds: number; endSeconds: number }[] } }) =>
  res.json().cuts.map((c) => [c.startSeconds, c.endSeconds]);

describe("cuts", () => {
  it("saves cuts in order and joins the ones that overlap", async () => {
    const id = await makeItem(libraryId, { durationSeconds: 600 });
    const url = `/api/media-items/${id}/cuts`;
    expect((await post(url, cut(100.04, 200))).statusCode).toBe(201);
    await post(url, cut(20, 40));
    await post(url, cut(300, 320));
    expect(spans(await post(url, cut(180, 310)))).toEqual([[20, 40], [100, 320]]);
    expect(spans(await get(url))).toEqual([[20, 40], [100, 320]]);
  });

  it("keeps them apart when several are saved at once", async () => {
    const id = await makeItem(libraryId, { durationSeconds: 600 });
    const url = `/api/media-items/${id}/cuts`;
    await Promise.all([cut(10, 50), cut(40, 80), cut(70, 100), cut(95, 120)].map((body) => post(url, body)));
    expect(spans(await get(url))).toEqual([[10, 120]]);
  });

  it("moves one, joining any it now reaches, and deletes one", async () => {
    const id = await makeItem(libraryId, { durationSeconds: 600 });
    const url = `/api/media-items/${id}/cuts`;
    await post(url, cut(10, 20));
    const [first, second] = (await post(url, cut(50, 60))).json().cuts;
    expect(spans(await put(`/api/cuts/${first.id}`, cut(12, 18)))).toEqual([[12, 18], [50, 60]]);
    expect(spans(await put(`/api/cuts/${first.id}`, cut(12, 55)))).toEqual([[12, 60]]);
    expect((await del(`/api/cuts/${second.id}`)).statusCode).toBe(404);
    expect(spans(await del(`/api/cuts/${first.id}`))).toEqual([]);
  });

  it("reaches the end when it is a moment short of it, and never goes past", async () => {
    const id = await makeItem(libraryId, { durationSeconds: 600 });
    expect(spans(await post(`/api/media-items/${id}/cuts`, cut(500, 599)))).toEqual([[500, 600]]);
    expect(spans(await post(`/api/media-items/${id}/cuts`, cut(450, 9999)))).toEqual([[450, 600]]);
  });

  it("refuses bad times, a slip of the finger, and cutting everything", async () => {
    const id = await makeItem(libraryId, { durationSeconds: 600 });
    for (const body of [{}, cut(-1, 5), { startSeconds: "1", endSeconds: 9 }, cut(9, 3), cut(5, 5.4), cut(0, 600)]) {
      expect((await post(`/api/media-items/${id}/cuts`, body)).statusCode).toBe(400);
    }
    expect((await post(`/api/media-items/999999/cuts`, cut(1, 5))).statusCode).toBe(404);
  });

  it("has a limit per video", async () => {
    const id = await makeItem(libraryId, { durationSeconds: 6000 });
    const profileId = await ownerProfileId();
    await db.insert(profileCuts).values(
      Array.from({ length: 100 }, (_, i) => ({ profileId, mediaItemId: id, ...cut(i * 10, i * 10 + 5) })),
    );
    expect((await post(`/api/media-items/${id}/cuts`, cut(5000, 5010))).statusCode).toBe(409);
    // Joining two still fits.
    expect((await post(`/api/media-items/${id}/cuts`, cut(0, 12))).statusCode).toBe(201);
  });

  it("keeps each profile's cuts to itself", async () => {
    const id = await makeItem(libraryId, { durationSeconds: 600 });
    const [mine] = (await post(`/api/media-items/${id}/cuts`, cut(10, 20))).json().cuts;
    const { cookie: other } = await signInOtherProfile();
    expect(spans(await get(`/api/media-items/${id}/cuts`, other))).toEqual([]);
    expect((await put(`/api/cuts/${mine.id}`, cut(1, 5), other)).statusCode).toBe(404);
    expect((await del(`/api/cuts/${mine.id}`, other)).statusCode).toBe(404);
  });

  it("leaves cut parts out of Best bits", async () => {
    const id = await makeItem(libraryId, { durationSeconds: 600 });
    const profileId = await ownerProfileId();
    const mark = (positionSeconds: number) => ({ profileId, mediaItemId: id, positionSeconds });
    await db.insert(fireMarks).values([mark(100), mark(105), mark(110), mark(400)]);
    const bits = async () => (await get("/api/best-bits")).json().clips;
    expect((await bits())[0].startSeconds).toBe(92);
    // The hot part is cut: the one mark left leads instead, trimmed where the next cut starts.
    await post(`/api/media-items/${id}/cuts`, cut(90, 120));
    await post(`/api/media-items/${id}/cuts`, cut(420, 500));
    expect(await bits()).toMatchObject([{ startSeconds: 392, endSeconds: 420 }]);
    await post(`/api/media-items/${id}/cuts`, cut(395, 430));
    expect(await bits()).toEqual([]);
  });
});
