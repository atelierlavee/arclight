// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { resetDatabase, signIn, testApp } from "../test/harness.js";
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

const report = (id: number, payload: Record<string, unknown>) =>
  app.inject({ method: "PUT", url: `/api/media-items/${id}/playback`, headers: { cookie }, payload });

async function played(): Promise<{ message: string; mediaItemId: number | null }[]> {
  const res = await app.inject({ method: "GET", url: "/api/activity?type=watch", headers: { cookie } });
  return res.json().events;
}

describe("Played in the activity log", () => {
  it("logs every play the player marks as started, and no heartbeat", async () => {
    const id = await makeItem(libraryId, { title: "Clip", durationSeconds: 1000 });

    expect((await report(id, { positionSeconds: 0, started: true })).statusCode).toBe(200);
    await report(id, { positionSeconds: 8 });
    await report(id, { positionSeconds: 16 });
    // Played again a moment later: a new play, logged again.
    await report(id, { positionSeconds: 754, started: true });

    const events = await played();
    expect(events.map((e) => e.message)).toEqual(['Played "Clip": from 12:34', 'Played "Clip"']);
    expect(events.every((e) => e.mediaItemId === id)).toBe(true);
  });
});
