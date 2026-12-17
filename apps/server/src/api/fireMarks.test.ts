// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { resetDatabase, signIn, signInOtherProfile, testApp } from "../test/harness.js";
import { makeItem, makeLibrary } from "../test/fixtures.js";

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
const del = (url: string, as = cookie) => app.inject({ method: "DELETE", url, headers: { cookie: as } });

describe("fire marks", () => {
  it("marks moments and lists them in playback order", async () => {
    const id = await makeItem(libraryId, { durationSeconds: 600 });
    expect((await post(`/api/media-items/${id}/fire-marks`, { positionSeconds: 300.7 })).statusCode).toBe(201);
    await post(`/api/media-items/${id}/fire-marks`, { positionSeconds: 120 });
    const marks = (await get(`/api/media-items/${id}/fire-marks`)).json().marks;
    expect(marks.map((m: { positionSeconds: number }) => m.positionSeconds)).toEqual([120, 300]);
  });

  it("clamps a mark past the end to the video's length", async () => {
    const id = await makeItem(libraryId, { durationSeconds: 100 });
    const created = (await post(`/api/media-items/${id}/fire-marks`, { positionSeconds: 100.4 })).json();
    expect(created.positionSeconds).toBe(100);
  });

  it("rejects a bad position", async () => {
    const id = await makeItem(libraryId);
    for (const positionSeconds of [-1, "10", null]) {
      expect((await post(`/api/media-items/${id}/fire-marks`, { positionSeconds })).statusCode).toBe(400);
    }
  });

  it("undoes a mark", async () => {
    const id = await makeItem(libraryId);
    const created = (await post(`/api/media-items/${id}/fire-marks`, { positionSeconds: 5 })).json();
    expect((await del(`/api/fire-marks/${created.id}`)).statusCode).toBe(200);
    expect((await get(`/api/media-items/${id}/fire-marks`)).json().marks).toEqual([]);
    expect((await del(`/api/fire-marks/${created.id}`)).statusCode).toBe(404);
  });

  it("keeps each profile's marks to itself", async () => {
    const id = await makeItem(libraryId);
    const created = (await post(`/api/media-items/${id}/fire-marks`, { positionSeconds: 5 })).json();
    const { cookie: other } = await signInOtherProfile();
    expect((await get(`/api/media-items/${id}/fire-marks`, other)).json().marks).toEqual([]);
    expect((await del(`/api/fire-marks/${created.id}`, other)).statusCode).toBe(404);
  });

  it("404s for an item that doesn't exist", async () => {
    expect((await post(`/api/media-items/999999/fire-marks`, { positionSeconds: 1 })).statusCode).toBe(404);
    expect((await get(`/api/media-items/999999/fire-marks`)).statusCode).toBe(404);
  });
});
