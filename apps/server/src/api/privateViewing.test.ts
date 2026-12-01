// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { resetDatabase, signIn, testApp } from "../test/harness.js";
import { makeItem, makeLibrary } from "../test/fixtures.js";
import { db } from "../db/client.js";
import { activityEvents, playbackHeatmap, playbackStates, watchLog } from "../db/schema.js";

/** Private viewing: nothing watched on the session is recorded while it's on. */

let app: FastifyInstance;
let cookie: string;
let itemId: number;

beforeAll(async () => {
  app = await testApp();
});
beforeEach(async () => {
  await resetDatabase();
  cookie = await signIn();
  const { libraryId } = await makeLibrary();
  itemId = await makeItem(libraryId, { title: "Clip", durationSeconds: 1000 });
});

const status = async () => (await app.inject({ method: "GET", url: "/api/auth/status", headers: { cookie } })).json();
const setPrivate = (on: unknown) =>
  app.inject({ method: "PUT", url: "/api/auth/private-viewing", headers: { cookie }, payload: { on } });
const report = (positionSeconds: number, started = false) =>
  app.inject({
    method: "PUT",
    url: `/api/media-items/${itemId}/playback`,
    headers: { cookie },
    payload: { positionSeconds, started },
  });

describe("private viewing", () => {
  it("is off until turned on, and says so in the auth status", async () => {
    expect((await status()).privateViewing).toBe(false);
    expect((await setPrivate(true)).json()).toEqual({ privateViewing: true });
    expect((await status()).privateViewing).toBe(true);
    expect((await setPrivate("yes")).statusCode).toBe(400);
  });

  it("records nothing about playback while on", async () => {
    await setPrivate(true);
    expect((await report(0, true)).statusCode).toBe(200);
    expect((await report(120)).statusCode).toBe(200);
    expect((await report(990)).statusCode).toBe(200);
    expect(await db.select().from(playbackStates)).toEqual([]);
    expect(await db.select().from(watchLog)).toEqual([]);
    expect(await db.select().from(playbackHeatmap)).toEqual([]);
    expect(await db.select().from(activityEvents)).toEqual([]);
  });

  it("records again once it's off", async () => {
    await setPrivate(true);
    await setPrivate(false);
    await report(0, true);
    await report(120);
    expect(await db.select().from(playbackStates)).toHaveLength(1);
  });

  it("still answers 404 for a video it can't see", async () => {
    await setPrivate(true);
    const res = await app.inject({
      method: "PUT",
      url: "/api/media-items/99999/playback",
      headers: { cookie },
      payload: { positionSeconds: 1 },
    });
    expect(res.statusCode).toBe(404);
  });
});
