// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { createTaste, learn, rerank, score, signalFor, type Moment } from "./moments";

function moment(itemId: number, performerIds: number[], extra: Partial<Moment> = {}): Moment {
  return {
    itemId,
    title: `Video ${itemId}`,
    thumbnailFile: null,
    durationSeconds: 600,
    startSeconds: 100,
    endSeconds: 130,
    source: "unseen",
    label: null,
    studio: null,
    performers: performerIds.map((id) => ({ id, name: `P${id}` })),
    tagIds: [],
    ...extra,
  };
}

describe("signalFor", () => {
  it("reads a quick swipe as a skip and watching it out as a keeper", () => {
    expect(signalFor(0.05)).toBe(-1);
    expect(signalFor(0.9)).toBe(1);
    expect(signalFor(0.4)).toBe(0);
    expect(signalFor(0.05, true)).toBe(2);
  });
});

describe("the session's taste", () => {
  it("likes what was watched out and dislikes what was skipped", () => {
    const taste = createTaste();
    learn(taste, moment(1, [10]), 1);
    learn(taste, moment(2, [20]), -1);
    expect(score(taste, moment(3, [10]))).toBeGreaterThan(0);
    expect(score(taste, moment(4, [20]))).toBeLessThan(0);
    expect(score(taste, moment(5, [30]))).toBeLessThan(score(taste, moment(3, [10])));
  });

  it("counts a studio and tags as well as the cast", () => {
    const taste = createTaste();
    learn(taste, moment(1, [], { studio: { id: 7, name: "S" }, tagIds: [3] }), 1);
    expect(score(taste, moment(2, [], { studio: { id: 7, name: "S" } }))).toBeGreaterThan(0);
    expect(score(taste, moment(3, [], { tagIds: [3] }))).toBeGreaterThan(0);
  });
});

describe("rerank", () => {
  it("puts what the session likes first and what it skipped last", () => {
    const taste = createTaste();
    learn(taste, moment(1, [10]), 2);
    learn(taste, moment(2, [20]), -2);
    const order = rerank([moment(3, [20]), moment(4, [30]), moment(5, [10])], taste).map((m) => m.itemId);
    expect(order[0]).toBe(5);
    expect(order[2]).toBe(3);
  });

  it("doesn't play the same performer twice running when there's something to put between", () => {
    const taste = createTaste();
    learn(taste, moment(1, [10]), 5);
    const order = rerank([moment(2, [10]), moment(3, [10]), moment(4, [30])], taste, moment(1, [10])).map(
      (m) => m.itemId,
    );
    // The one on screen is performer 10, so a different face goes first.
    expect(order[0]).toBe(4);
    expect(order).toHaveLength(3);
  });

  it("keeps every moment", () => {
    const list = [moment(1, [1]), moment(2, [1]), moment(3, [1])];
    expect(rerank(list, createTaste()).map((m) => m.itemId).sort()).toEqual([1, 2, 3]);
  });
});
