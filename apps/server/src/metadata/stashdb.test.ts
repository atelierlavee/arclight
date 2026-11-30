// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { isListedPerformer, mapScene, pickCover } from "./stashdb.js";

const performer = (name: string, gender: string | null) => ({
  performer: { name, disambiguation: null, gender },
});

describe("mapScene", () => {
  it("lists women only, leaving out male performers", () => {
    const scene = mapScene({
      id: "1",
      title: "A Lovely Time Of Year",
      details: null,
      date: "2022-12-10",
      studio: { name: "Freeuse Fantasy" },
      performers: [
        performer("Nikki Zee", "FEMALE"),
        performer("Kay Lovely", "FEMALE"),
        performer("Tommy Gunn", "MALE"),
        performer("Some One", "TRANSGENDER_MALE"),
      ],
      tags: [],
    });
    expect(scene.performers).toEqual(["Nikki Zee", "Kay Lovely"]);
  });

  it("lists only those StashDB marks female", () => {
    expect(isListedPerformer("FEMALE")).toBe(true);
    for (const other of [null, "MALE", "TRANSGENDER_FEMALE", "TRANSGENDER_MALE", "NON_BINARY", "INTERSEX"]) {
      expect(isListedPerformer(other)).toBe(false);
    }
  });
});

describe("pickCover", () => {
  const image = (url: string, width: number, height: number) => ({ url, width, height });

  it("takes the largest landscape image", () => {
    expect(
      pickCover([
        image("https://stashdb.org/images/small", 1280, 720),
        image("https://stashdb.org/images/portrait", 2000, 3000),
        image("https://stashdb.org/images/big", 5760, 3240),
      ]),
    ).toBe("https://stashdb.org/images/big");
  });

  it("falls back to the largest portrait image", () => {
    expect(
      pickCover([image("https://stashdb.org/images/a", 600, 900), image("https://stashdb.org/images/b", 960, 1086)]),
    ).toBe("https://stashdb.org/images/b");
  });

  it("offers nothing when there is no https image", () => {
    expect(pickCover([image("http://stashdb.org/images/a", 1920, 1080)])).toBeNull();
    expect(pickCover([])).toBeNull();
    expect(pickCover(undefined)).toBeNull();
  });
});
