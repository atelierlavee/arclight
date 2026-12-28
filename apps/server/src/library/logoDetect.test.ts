// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { execFile } from "node:child_process";
import { mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "../db/client.js";
import { mediaItems, studios, videoLogos, type LogoBox } from "../db/schema.js";
import { notePlayback, resetBusyForTest } from "../ai/busy.js";
import { resetDatabase, signIn, signInOtherProfile, testApp } from "../test/harness.js";
import { attachFile, makeItem, makeLibrary, makeStudio } from "../test/fixtures.js";
import {
  cropFor,
  findLogoBox,
  FRAME_HEIGHT,
  FRAME_WIDTH,
  MAX_CROP,
  refreshStudioBoxes,
  resolveLogoCrop,
  runLogoPass,
  studioLogoBox,
  type GreyFrame,
} from "./logoDetect.js";

const run = promisify(execFile);
const W = FRAME_WIDTH;
const H = FRAME_HEIGHT;

/** A small seeded random source, so a failing test fails the same way twice. */
function random(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

type Patch = { x: number; y: number; w: number; h: number };

/**
 * Frames of changing noise (a picture that moves), with lettering-like
 * stripes drawn in the same place on every frame when a logo is given.
 */
function frames(options: { count?: number; logo?: Patch; level?: number; spread?: number; still?: boolean; bars?: number } = {}): GreyFrame[] {
  const { count = 20, logo, level = 128, spread = 100, still = false, bars = 0 } = options;
  const next = random(7);
  let first: Uint8Array | null = null;
  return Array.from({ length: count }, () => {
    const data =
      still && first
        ? first.slice()
        : Uint8Array.from({ length: W * H }, () => Math.max(0, Math.min(255, level + (next() - 0.5) * 2 * spread)));
    first ??= data;
    // Letterbox bars: black and still.
    for (let y = 0; y < bars; y++) {
      data.fill(0, y * W, (y + 1) * W);
      data.fill(0, (H - 1 - y) * W, (H - y) * W);
    }
    if (logo) {
      for (let y = logo.y; y < logo.y + logo.h; y++) {
        for (let x = logo.x; x < logo.x + logo.w; x++) data[y * W + x] = Math.floor((x - logo.x) / 3) % 2 === 0 ? 255 : 20;
      }
    }
    return { width: W, height: H, data };
  });
}

describe("finding a logo", () => {
  it("finds a still corner logo over a changing picture", () => {
    const found = findLogoBox(frames({ logo: { x: 540, y: 320, w: 70, h: 20 } }));
    expect(found.why).toBe("found");
    const box = found.box!;
    // Within a few pixels of where it was drawn, as fractions of the frame.
    expect(box.x).toBeCloseTo(540 / W, 1);
    expect(box.y).toBeCloseTo(320 / H, 1);
    expect(box.x + box.w).toBeGreaterThan(600 / W);
    expect(box.y + box.h).toBeGreaterThan(335 / H);
    expect(box.w).toBeLessThan(0.15);
  });

  it("finds nothing in a changing picture without one", () => {
    expect(findLogoBox(frames())).toEqual({ box: null, why: "none" });
  });

  it("skips a dark video", () => {
    expect(findLogoBox(frames({ level: 10, spread: 10, logo: { x: 540, y: 320, w: 70, h: 20 } })).why).toBe("dark");
  });

  it("skips a still video, where everything would look like a logo", () => {
    const found = findLogoBox(frames({ still: true, logo: { x: 540, y: 320, w: 70, h: 20 } }));
    expect(found).toEqual({ box: null, why: "still" });
  });

  it("rejects a still patch in the middle of the picture", () => {
    expect(findLogoBox(frames({ logo: { x: 290, y: 160, w: 70, h: 20 } })).box).toBeNull();
  });

  it("doesn't take the edge of letterbox bars for a logo", () => {
    expect(findLogoBox(frames({ bars: 40 })).box).toBeNull();
  });

  it("finds a logo sitting in a letterbox bar", () => {
    const found = findLogoBox(frames({ bars: 40, logo: { x: 540, y: 330, w: 70, h: 16 } }));
    expect(found.why).toBe("found");
  });

  it("needs enough frames to compare", () => {
    expect(findLogoBox(frames({ count: 3 })).why).toBe("too few frames");
  });
});

describe("a studio's logo", () => {
  const corner: LogoBox = { x: 0.85, y: 0.9, w: 0.1, h: 0.05 };
  const nudged = (dx: number): LogoBox => ({ ...corner, x: corner.x + dx });

  it("needs three videos that agree", () => {
    expect(studioLogoBox([corner, nudged(0.01)])).toBeNull();
    const box = studioLogoBox([corner, nudged(0.01), nudged(-0.01), { x: 0.02, y: 0.02, w: 0.1, h: 0.05 }]);
    expect(box).not.toBeNull();
    expect(box!.x).toBeCloseTo(0.85, 2);
  });

  it("doesn't count boxes in different places", () => {
    expect(studioLogoBox([corner, { x: 0.02, y: 0.02, w: 0.1, h: 0.05 }, { x: 0.02, y: 0.9, w: 0.1, h: 0.05 }])).toBeNull();
  });
});

describe("the crop", () => {
  it("cuts the strip under a bottom-corner logo, plus a margin", () => {
    expect(cropFor({ x: 0.85, y: 0.92, w: 0.1, h: 0.05 })).toEqual({ edge: "bottom", fraction: 0.09 });
  });

  it("crops a top logo from the top", () => {
    expect(cropFor({ x: 0.05, y: 0.03, w: 0.12, h: 0.05 })).toEqual({ edge: "top", fraction: 0.09 });
  });

  it("takes a column off the side when that costs less picture", () => {
    // A tall, narrow logo down the right side.
    expect(cropFor({ x: 0.95, y: 0.6, w: 0.03, h: 0.3 })).toEqual({ edge: "right", fraction: 0.06 });
  });

  it("crops nothing past 15%", () => {
    expect(cropFor({ x: 0.4, y: 0.8, w: 0.2, h: 0.05 })).toBeNull();
    expect(cropFor({ x: 0.85, y: 1 - MAX_CROP, w: 0.1, h: 0.05 })).toBeNull();
  });

  it("follows the video's own choice before the studio's", () => {
    const box: LogoBox = { x: 0.85, y: 0.92, w: 0.1, h: 0.05 };
    expect(resolveLogoCrop({ videoBox: null, studioBox: box, videoHide: null, studioHide: true })?.hidden).toBe(true);
    expect(resolveLogoCrop({ videoBox: null, studioBox: box, videoHide: false, studioHide: true })?.hidden).toBe(false);
    expect(resolveLogoCrop({ videoBox: box, studioBox: null, videoHide: true, studioHide: false })?.hidden).toBe(true);
    expect(resolveLogoCrop({ videoBox: null, studioBox: null, videoHide: true, studioHide: true })).toBeNull();
  });

  it("ignores a video's box that disagrees with its studio's", () => {
    const studioBox: LogoBox = { x: 0.85, y: 0.92, w: 0.1, h: 0.05 };
    const wrong: LogoBox = { x: 0.02, y: 0.02, w: 0.1, h: 0.04 };
    expect(resolveLogoCrop({ videoBox: wrong, studioBox, videoHide: true, studioHide: null })?.edge).toBe("bottom");
    // With no studio to disagree with, the video's own box stands.
    expect(resolveLogoCrop({ videoBox: wrong, studioBox: null, videoHide: true, studioHide: null })?.edge).toBe("top");
  });
});

describe("logo detection over the library", () => {
  let app: FastifyInstance;
  let cookie: string;
  let libraryId: number;
  let rootId: number;
  const scratch = path.join(tmpdir(), `logo-detect-test-${process.pid}`);
  const corner: LogoBox = { x: 0.85, y: 0.9, w: 0.1, h: 0.05 };

  beforeAll(async () => {
    app = await testApp();
    await mkdir(scratch, { recursive: true });
  });
  beforeEach(async () => {
    await resetDatabase();
    cookie = await signIn();
    ({ libraryId, rootId } = await makeLibrary());
    resetBusyForTest();
  });
  afterAll(async () => {
    await rm(scratch, { recursive: true, force: true });
  });

  const detail = (id: number, as = cookie) => app.inject({ method: "GET", url: `/api/media-items/${id}`, headers: { cookie: as } });
  const hideLogo = (id: number, hide: unknown, as = cookie) =>
    app.inject({ method: "PUT", url: `/api/media-items/${id}/hide-logo`, headers: { cookie: as }, payload: { hide } });
  const patchStudio = (id: number, payload: Record<string, unknown>, as = cookie) =>
    app.inject({ method: "PATCH", url: `/api/studios/${id}`, headers: { cookie: as }, payload });

  it("finds the logo burnt into a real file, once", async () => {
    // Changing noise with a still striped patch in the bottom-right corner.
    const file = path.join(scratch, "corner-logo.mp4");
    await run("ffmpeg", [
      "-y", "-v", "error",
      "-f", "lavfi", "-i", "color=c=gray:s=640x360:d=40:r=5,noise=alls=80:allf=t",
      "-vf", [
        "drawbox=x=540:y=318:w=6:h=22:color=white:t=fill",
        "drawbox=x=552:y=318:w=6:h=22:color=white:t=fill",
        "drawbox=x=564:y=318:w=6:h=22:color=white:t=fill",
        "drawbox=x=576:y=318:w=6:h=22:color=white:t=fill",
        "drawbox=x=588:y=318:w=6:h=22:color=white:t=fill",
      ].join(","),
      "-g", "5", "-pix_fmt", "yuv420p", file,
    ]);
    const studioId = await makeStudio("Corner Studio");
    const id = await makeItem(libraryId, { title: "Corner", durationSeconds: 40, studioId });
    await attachFile(id, rootId, file, "logo-hash");

    const outcome = await runLogoPass();
    expect(outcome).toMatchObject({ checked: 1, found: 1 });
    const [row] = await db.select().from(videoLogos).where(eq(videoLogos.mediaItemId, id));
    expect(row.box!.x).toBeGreaterThan(0.8);
    expect(row.box!.y).toBeGreaterThan(0.85);

    // Off until someone turns it on; no studio box yet with one video.
    const crop = (await detail(id)).json().logoCrop;
    expect(crop).toMatchObject({ edge: "bottom", hidden: false });
    expect(crop.fraction).toBeGreaterThan(0.08);
    expect(crop.fraction).toBeLessThanOrEqual(MAX_CROP);

    expect((await runLogoPass()).checked).toBe(0);
  }, 60_000);

  it("waits while a video plays", async () => {
    const id = await makeItem(libraryId, { title: "Any", durationSeconds: 40 });
    await attachFile(id, rootId, path.join(scratch, "missing.mp4"));
    notePlayback();
    expect((await runLogoPass()).stoppedBecause).toBe("a video is playing");
  });

  it("confirms a studio's logo from three of its videos and lets a video's choice win", async () => {
    const studioId = await makeStudio("Watermarked");
    const ids: number[] = [];
    for (const title of ["One", "Two", "Three", "Four"]) {
      ids.push(await makeItem(libraryId, { title, durationSeconds: 600, studioId }));
    }
    // Three found it; the fourth couldn't tell.
    for (const id of ids.slice(0, 3)) await db.insert(videoLogos).values({ mediaItemId: id, box: corner, framesKey: "x" });
    await db.insert(videoLogos).values({ mediaItemId: ids[3], box: null, framesKey: "x" });
    await refreshStudioBoxes();

    const studio = (await app.inject({ method: "GET", url: `/api/studios/${studioId}`, headers: { cookie } })).json();
    expect(studio).toMatchObject({ hasLogo: true, hideLogo: false });

    // The studio's box covers the undecided video too.
    expect((await detail(ids[3])).json().logoCrop).toMatchObject({ edge: "bottom", hidden: false });

    expect((await patchStudio(studioId, { hideLogo: true })).statusCode).toBe(200);
    expect((await detail(ids[3])).json().logoCrop.hidden).toBe(true);

    // This one video shown as it is, whatever the studio says.
    const off = await hideLogo(ids[3], false);
    expect(off.statusCode).toBe(200);
    expect(off.json().logoCrop.hidden).toBe(false);
    expect((await detail(ids[3])).json().logoCrop.hidden).toBe(false);
    expect((await detail(ids[0])).json().logoCrop.hidden).toBe(true);

    // Null follows the studio again.
    await hideLogo(ids[3], null);
    expect((await detail(ids[3])).json().logoCrop.hidden).toBe(true);
    const [item] = await db.select({ hide: mediaItems.hideLogo }).from(mediaItems).where(eq(mediaItems.id, ids[3]));
    expect(item.hide).toBeNull();

    expect((await hideLogo(ids[3], "yes")).statusCode).toBe(400);
    expect((await patchStudio(studioId, { hideLogo: "yes" })).statusCode).toBe(400);

    // Two videos left with a box: no longer confirmed.
    await db.delete(videoLogos).where(eq(videoLogos.mediaItemId, ids[0]));
    await refreshStudioBoxes();
    const [row] = await db.select({ box: studios.logoBox }).from(studios).where(eq(studios.id, studioId));
    expect(row.box).toBeNull();
  });

  it("is the owner's to change", async () => {
    const studioId = await makeStudio("Watermarked");
    const id = await makeItem(libraryId, { title: "One", durationSeconds: 600, studioId });
    await db.insert(videoLogos).values({ mediaItemId: id, box: corner, framesKey: "x" });
    const { cookie: guest } = await signInOtherProfile("guest");

    expect((await hideLogo(id, true, guest)).statusCode).toBe(403);
    expect((await patchStudio(studioId, { hideLogo: true }, guest)).statusCode).toBe(403);
    // But every profile plays it the owner's way.
    await hideLogo(id, true);
    expect((await detail(id, guest)).json().logoCrop.hidden).toBe(true);
  });
});
