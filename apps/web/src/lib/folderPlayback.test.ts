// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { playOrder } from "./folderPlayback";

const v = (id: number, watched = false, positionSeconds = 0) => ({
  id,
  title: String(id),
  thumbnailFile: null,
  durationSeconds: 100,
  watched,
  positionSeconds,
});

describe("playing a folder", () => {
  const videos = [v(1, true), v(2), v(3, false, 40), v(4)];
  const ids = (list: { id: number }[]) => list.map((x) => x.id);

  it("plays everything in order", () => {
    expect(ids(playOrder(videos, "all"))).toEqual([1, 2, 3, 4]);
  });

  it("shuffles everything", () => {
    expect(ids(playOrder(videos, "shuffle", () => 0)).sort()).toEqual([1, 2, 3, 4]);
  });

  it("resumes the one you're part-way through, then the rest unwatched", () => {
    expect(ids(playOrder(videos, "resume"))).toEqual([3, 2, 4]);
    expect(ids(playOrder([v(1, true), v(2)], "resume"))).toEqual([2]);
    expect(playOrder([v(1, true)], "resume")).toEqual([]);
  });
});
