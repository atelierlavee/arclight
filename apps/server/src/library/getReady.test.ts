// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { beforeEach, describe, expect, it, vi } from "vitest";

/** The jobs themselves are tested where they live; here, their order and what is reported. */
const jobs = vi.hoisted(() => ({
  ran: [] as string[],
  stops: {} as Record<string, string | null | Error>,
  visual: true,
  counts: { photos: [0, 0], videos: [0, 0], sound: [0, 0], logos: [0, 0] } as Record<string, [number, number]>,
}));
const { run, count } = vi.hoisted(() => ({
  run: (name: string) => async () => {
    jobs.ran.push(name);
    const stop = jobs.stops[name] ?? null;
    if (stop instanceof Error) throw stop;
    return { stoppedBecause: stop };
  },
  count: (name: string) => ({ done: jobs.counts[name][0], total: jobs.counts[name][1] }),
}));

vi.mock("../ai/clip.js", () => ({ visualSearchEnabled: () => jobs.visual }));
vi.mock("../ai/imageQueue.js", () => ({
  runImagePass: run("images"),
  imageProgress: async () => ({ photos: count("photos"), videos: count("videos") }),
}));
vi.mock("./sceneReading.js", () => ({ runReadingPass: run("reading"), soundProgress: async () => count("sound") }));
vi.mock("./logoDetect.js", () => ({ runLogoPass: run("logos"), logoProgress: async () => count("logos") }));

import { enableGetReady, getReady, readyProgress, resetGetReadyForTest, runRound } from "./getReady.js";

beforeEach(() => {
  jobs.ran = [];
  jobs.stops = {};
  jobs.visual = true;
  jobs.counts = { photos: [5, 5], videos: [2, 6], sound: [1, 6], logos: [0, 6] };
  resetGetReadyForTest();
});

describe("a round", () => {
  it("runs every job in order", async () => {
    expect(await runRound()).toBeNull();
    expect(jobs.ran).toEqual(["images", "reading", "logos"]);
  });

  it("stops where the machine was needed, and says why", async () => {
    jobs.stops.reading = "a video is playing";
    expect(await runRound()).toBe("a video is playing");
    expect(jobs.ran).toEqual(["images", "reading"]);
  });

  it("goes on past a job that fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    jobs.stops.images = new Error("no model");
    expect(await runRound()).toBeNull();
    expect(jobs.ran).toEqual(["images", "reading", "logos"]);
  });

  it("leaves the picture index out without local AI", async () => {
    jobs.visual = false;
    await runRound();
    expect(jobs.ran).toEqual(["reading", "logos"]);
    expect((await readyProgress()).steps.map((step) => step.key)).toEqual(["sound", "logos"]);
  });
});

describe("progress", () => {
  it("adds the steps up, and is neither working nor paused before a round", async () => {
    expect(await readyProgress()).toMatchObject({ done: 8, total: 23, working: false, paused: null });
  });

  it("does nothing until it is turned on, then shows it working, paused and finished", async () => {
    getReady();
    expect(jobs.ran).toEqual([]);

    vi.useFakeTimers({ toFake: ["setTimeout", "setInterval"] });
    try {
      enableGetReady();
      jobs.stops.logos = "a video is playing";
      getReady();
      expect((await readyProgress()).working).toBe(true);
      await vi.waitFor(async () => expect(await readyProgress()).toMatchObject({ working: false, paused: "a video is playing" }));

      // Tried again a minute later, by itself.
      jobs.stops = {};
      jobs.ran = [];
      await vi.advanceTimersByTimeAsync(60_000);
      expect(jobs.ran).toEqual(["images", "reading", "logos"]);
      resetGetReadyForTest();
      jobs.counts = { photos: [5, 5], videos: [6, 6], sound: [6, 6], logos: [6, 6] };
      expect(await readyProgress()).toMatchObject({ done: 23, total: 23, working: false, paused: null });
    } finally {
      vi.useRealTimers();
    }
  });
});
