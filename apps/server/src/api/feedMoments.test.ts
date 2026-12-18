// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { resetDatabase, signIn, testApp } from "../test/harness.js";
import { linkPerformer, makeItem, makeLibrary, makePerformer, makePhoto, ownerProfileId } from "../test/fixtures.js";
import { db } from "../db/client.js";
import {
  albums,
  mediaItems,
  performers,
  profilePerformerState,
  stashdbCatalogueChecks,
  stashdbScenes,
} from "../db/schema.js";
import { anniversaryOn, recentMilestone, yearsBetween } from "../library/feedMoments.js";
import { viewerToday } from "./feedMoments.js";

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

const today = new Date().toISOString().slice(0, 10);
function thisWeek(now = new Date()) {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
  return `start=${encodeURIComponent(start.toISOString())}&week=${start.toISOString().slice(0, 10)}`;
}
const moments = async () =>
  (await app.inject({ method: "GET", url: `/api/feed/moments?today=${today}&${thisWeek()}`, headers: { cookie } })).json()
    .moments as { kind: string; [key: string]: unknown }[];

async function follow(performerId: number) {
  await db
    .insert(profilePerformerState)
    .values({ profileId: await ownerProfileId(), performerId, followedAt: new Date() });
}

/** `years` years before today, same month and day. */
function yearsAgo(years: number, from = today): string {
  const [y, m, d] = from.split("-");
  return `${Number(y) - years}-${m}-${d}`;
}
function daysAgo(days: number): string {
  return new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
}

describe("date helpers", () => {
  it("marks a 29 February birthday on the 28th in other years", () => {
    expect(anniversaryOn("2000-02-29", "2027-02-28")).toBe(true);
    expect(anniversaryOn("2000-02-29", "2028-02-28")).toBe(false);
    expect(anniversaryOn("2000-02-29", "2028-02-29")).toBe(true);
  });

  it("counts whole years", () => {
    expect(yearsBetween("2000-06-15", "2026-06-14")).toBe(25);
    expect(yearsBetween("2000-06-15", "2026-06-15")).toBe(26);
  });

  it("finds the highest milestone passed recently", () => {
    const dates = Array.from({ length: 100 }, (_, i) => (i < 99 ? "2020-01-01" : "2026-12-10"));
    expect(recentMilestone(dates, "2026-12-17")).toEqual({ scenes: 100, date: "2026-12-10" });
    expect(recentMilestone(dates, "2027-03-01")).toBeNull();
  });

  it("only accepts the viewer's day within a day of the server's", () => {
    const now = new Date("2026-12-17T12:00:00Z");
    expect(viewerToday("2026-12-18", now)).toBe("2026-12-18");
    expect(viewerToday("2026-12-20", now)).toBeNull();
    expect(viewerToday("nonsense", now)).toBeNull();
    expect(viewerToday(undefined, now)).toBe("2026-12-17");
  });
});

describe("GET /api/feed/moments", () => {
  it("posts a followed performer's birthday, with their age", async () => {
    const id = await makePerformer("Bday");
    await db.update(performers).set({ birthdate: yearsAgo(30) }).where(eq(performers.id, id));
    await follow(id);
    const birthday = (await moments()).find((m) => m.kind === "birthday");
    expect(birthday).toMatchObject({ performer: { id, name: "Bday" }, age: 30 });
  });

  it("ignores birthdays of people you don't follow", async () => {
    const id = await makePerformer("Stranger");
    await db.update(performers).set({ birthdate: yearsAgo(30) }).where(eq(performers.id, id));
    expect((await moments()).some((m) => m.kind === "birthday")).toBe(false);
  });

  it("posts a first-scene anniversary and a milestone from a complete catalogue", async () => {
    const id = await makePerformer("Vet");
    await db.update(performers).set({ stashdbId: "sdb-vet" }).where(eq(performers.id, id));
    await follow(id);
    const dates = [yearsAgo(5), ...Array.from({ length: 23 }, () => "2023-01-01"), daysAgo(3)];
    await db.insert(stashdbScenes).values(
      dates.map((date, i) => ({ sceneId: `s${i}`, title: i === 0 ? "The first" : `Scene ${i}`, date, performerStashdbIds: ["sdb-vet"] })),
    );
    await db.insert(stashdbCatalogueChecks).values({ performerStashdbId: "sdb-vet", total: dates.length });

    const found = await moments();
    expect(found.find((m) => m.kind === "debut")).toMatchObject({ years: 5, firstScene: "The first" });
    expect(found.find((m) => m.kind === "milestone")).toMatchObject({ scenes: 25 });
  });

  it("claims nothing from an incomplete catalogue", async () => {
    const id = await makePerformer("Partial");
    await db.update(performers).set({ stashdbId: "sdb-p" }).where(eq(performers.id, id));
    await follow(id);
    await db.insert(stashdbScenes).values({ sceneId: "p1", date: yearsAgo(3), performerStashdbIds: ["sdb-p"] });
    await db.insert(stashdbCatalogueChecks).values({ performerStashdbId: "sdb-p", total: 40 });
    expect((await moments()).some((m) => m.kind === "debut" || m.kind === "milestone")).toBe(false);
  });

  it("posts a new photo set only when its video is visible", async () => {
    const [shownAlbum] = await db.insert(albums).values({ path: "/a", title: "Shown set" }).returning();
    const [secretAlbum] = await db.insert(albums).values({ path: "/b", title: "Secret set" }).returning();
    const shown = await makeItem(libraryId, { title: "Shown" });
    const secret = await makeItem(libraryId, { title: "Secret", missingSince: new Date() });
    await db.update(mediaItems).set({ albumId: shownAlbum.id }).where(eq(mediaItems.id, shown));
    await db.update(mediaItems).set({ albumId: secretAlbum.id }).where(eq(mediaItems.id, secret));
    for (const albumId of [shownAlbum.id, secretAlbum.id]) {
      const photo = await makePhoto(libraryId);
      await db.update(mediaItems).set({ albumId }).where(eq(mediaItems.id, photo));
    }
    const albumPosts = (await moments()).filter((m) => m.kind === "album");
    expect(albumPosts).toHaveLength(1);
    expect(albumPosts[0]).toMatchObject({ title: "Shown set", photoCount: 1, video: { id: shown } });
  });

  it("leads with the week's muse", async () => {
    const id = await makePerformer("Muse");
    const item = await makeItem(libraryId, { title: "Muse scene" });
    await linkPerformer(item, id);
    await follow(id);
    const [first] = await moments();
    expect(first).toMatchObject({ kind: "muse", performer: { id } });
  });
});
