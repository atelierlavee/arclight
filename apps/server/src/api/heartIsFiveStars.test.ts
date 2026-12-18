// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { resetDatabase, signIn, testApp } from "../test/harness.js";
import { makeItem, makeLibrary, makePhoto, ownerProfileId } from "../test/fixtures.js";
import { readItemState } from "../library/profileState.js";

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

async function patch(id: number, body: { isFavorite?: boolean; rating?: number | null }) {
  const res = await app.inject({ method: "PATCH", url: `/api/media-items/${id}`, headers: { cookie }, payload: body });
  expect(res.statusCode).toBe(200);
}

const state = async (id: number) => readItemState(await ownerProfileId(), id);

describe("a heart on a video is five stars", () => {
  it("hearting rates it 5, un-hearting clears the rating", async () => {
    const id = await makeItem(libraryId, { rating: 3 });
    await patch(id, { isFavorite: true });
    expect(await state(id)).toEqual({ isFavorite: true, rating: 5 });
    await patch(id, { isFavorite: false });
    expect(await state(id)).toEqual({ isFavorite: false, rating: null });
  });

  it("five stars hearts it; any other rating, or none, takes the heart off", async () => {
    const id = await makeItem(libraryId);
    await patch(id, { rating: 5 });
    expect(await state(id)).toEqual({ isFavorite: true, rating: 5 });
    await patch(id, { rating: 4 });
    expect(await state(id)).toEqual({ isFavorite: false, rating: 4 });
    await patch(id, { rating: 5 });
    await patch(id, { rating: null });
    expect(await state(id)).toEqual({ isFavorite: false, rating: null });
  });

  it("lets the rating win when both arrive, as an undo sends them", async () => {
    const id = await makeItem(libraryId);
    await patch(id, { isFavorite: true, rating: 3 });
    expect(await state(id)).toEqual({ isFavorite: false, rating: 3 });
    await patch(id, { isFavorite: false, rating: 5 });
    expect(await state(id)).toEqual({ isFavorite: true, rating: 5 });
  });

  it("leaves a photo's heart alone: photos have no stars", async () => {
    const id = await makePhoto(libraryId);
    await patch(id, { isFavorite: true });
    expect(await state(id)).toEqual({ isFavorite: true, rating: null });
    await patch(id, { isFavorite: false });
    expect(await state(id)).toEqual({ isFavorite: false, rating: null });
  });
});
