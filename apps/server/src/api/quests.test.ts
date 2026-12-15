// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { resetDatabase, signIn, signInOtherProfile, testApp } from "../test/harness.js";
import { makeItem, makeLibrary, makeStudio, ownerProfileId, setItemStateFor } from "../test/fixtures.js";
import { eq } from "drizzle-orm";
import { db } from "../db/client.js";
import { bookmarks, playbackStates, watchLog } from "../db/schema.js";
import { setProfileSetting } from "../library/profileSettings.js";
import { pickQuests, QUESTS, weekWindow } from "./quests.js";

let app: FastifyInstance;
let cookie: string;
let libraryId: number;

/** This UTC week, as the browser in UTC would send it. */
function thisWeek() {
  const now = new Date();
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
  return { start, week: start.toISOString().slice(0, 10) };
}

const quests = async (as = cookie) => {
  const { start, week } = thisWeek();
  const res = await app.inject({
    method: "GET",
    url: `/api/quests?start=${encodeURIComponent(start.toISOString())}&week=${week}`,
    headers: { cookie: as },
  });
  expect(res.statusCode).toBe(200);
  return res.json();
};

/** Fixes this week's three, so a test can drive the ones it is about. */
async function setPicks(picks: string[], baseline = { rated: 0, tiered: 0, noted: 0 }) {
  const { start, week } = thisWeek();
  await setProfileSetting(await ownerProfileId(), "quests", {
    week,
    start: start.toISOString(),
    picks,
    baseline,
    completed: {},
    cleared: [],
  });
}

beforeAll(async () => {
  app = await testApp();
});
beforeEach(async () => {
  await resetDatabase();
  cookie = await signIn();
  ({ libraryId } = await makeLibrary());
});

describe("drawing the week", () => {
  it("draws one per group when it can, the same way every time", () => {
    const all = QUESTS.map((quest) => quest.id);
    const picks = pickQuests("1:2026-12-14", all);
    expect(picks).toHaveLength(3);
    expect(new Set(picks.map((id) => QUESTS.find((q) => q.id === id)!.group))).toEqual(
      new Set(["watch", "curate", "moments"]),
    );
    expect(pickQuests("1:2026-12-14", all)).toEqual(picks);
  });

  it("fills from any group when one has nothing possible", () => {
    const picks = pickQuests("seed", ["finish-three", "long-haul", "new-studio", "bookmark-three"]);
    expect(picks).toHaveLength(3);
    expect(picks).toContain("bookmark-three");
  });

  it("refuses a week that isn't this one", () => {
    const now = new Date("2026-12-16T12:00:00Z");
    expect(weekWindow({ start: "2026-12-14T00:00:00Z", week: "2026-12-14" }, now)).not.toBeNull();
    expect(weekWindow({ start: "2026-11-30T00:00:00Z", week: "2026-11-30" }, now)).toBeNull();
    expect(weekWindow({ start: "2026-12-28T00:00:00Z", week: "2026-12-28" }, now)).toBeNull();
    expect(weekWindow({ start: "nonsense", week: "2026-12-14" }, now)).toBeNull();
    expect(weekWindow({ start: "2026-12-14T00:00:00Z", week: "14/12" }, now)).toBeNull();
    // No week at all: the UTC one.
    expect(weekWindow({}, now)?.week).toBe("2026-12-14");
  });

  it("answers 400 for a bad week, and the same three on every call", async () => {
    for (let i = 0; i < 6; i++) await makeItem(libraryId, { durationSeconds: 600 });
    const bad = await app.inject({ method: "GET", url: "/api/quests?start=x&week=y", headers: { cookie } });
    expect(bad.statusCode).toBe(400);

    const first = await quests();
    expect(first.quests).toHaveLength(3);
    const second = await quests();
    expect(second.quests.map((q: { id: string }) => q.id)).toEqual(first.quests.map((q: { id: string }) => q.id));
  });
});

describe("progress", () => {
  it("counts videos finished this week, and announces a quest once", async () => {
    await setPicks(["finish-three", "bookmark-three"]);
    const profile = await ownerProfileId();
    const ids = [await makeItem(libraryId), await makeItem(libraryId), await makeItem(libraryId)];
    const lastMonth = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000);
    await db.insert(playbackStates).values([
      { profileId: profile, mediaItemId: ids[0], completedAt: new Date() },
      { profileId: profile, mediaItemId: ids[1], completedAt: new Date() },
      // Finished before the week: doesn't count.
      { profileId: profile, mediaItemId: ids[2], completedAt: lastMonth },
    ]);

    let body = await quests();
    const finish = () => body.quests.find((q: { id: string }) => q.id === "finish-three");
    expect(finish()).toMatchObject({ progress: 2, goal: 3, completedAt: null });
    expect(body.fresh).toEqual([]);

    await db.insert(playbackStates).values({ profileId: profile, mediaItemId: await makeItem(libraryId), completedAt: new Date() });
    body = await quests();
    expect(finish()).toMatchObject({ progress: 3 });
    expect(finish().completedAt).toBeTruthy();
    expect(body.fresh).toEqual(["finish-three"]);

    // Already announced.
    body = await quests();
    expect(body.fresh).toEqual([]);
    expect(body.weeksCleared).toBe(0);
  });

  it("counts ratings against Monday's baseline, so old ratings don't", async () => {
    const rated = await makeItem(libraryId, { rating: 4 });
    for (let i = 0; i < 6; i++) await makeItem(libraryId);
    await setPicks(["rate-five"], { rated: 1, tiered: 0, noted: 0 });
    expect((await quests()).quests[0].progress).toBe(0);

    await setItemStateFor(await makeItem(libraryId), { rating: 5 });
    await setItemStateFor(rated, { rating: 2 });
    expect((await quests()).quests[0].progress).toBe(1);
  });

  it("clears the week when every quest is done", async () => {
    await setPicks(["bookmark-three"]);
    const profile = await ownerProfileId();
    const id = await makeItem(libraryId);
    await db.insert(bookmarks).values([1, 2, 3].map((s) => ({ profileId: profile, mediaItemId: id, positionSeconds: s })));
    const body = await quests();
    expect(body.quests[0].completedAt).toBeTruthy();
    expect(body.weeksCleared).toBe(1);
    expect((await quests()).weeksCleared).toBe(1);
  });

  it("counts a first studio watched, and suggests one never seen", async () => {
    await setPicks(["new-studio"]);
    const profile = await ownerProfileId();
    const seenStudio = await makeStudio("Seen Before");
    const freshStudio = await makeStudio("Never Seen");
    const old = await makeItem(libraryId, { studioId: seenStudio, title: "Old" });
    const another = await makeItem(libraryId, { studioId: seenStudio, title: "Same studio" });
    const fresh = await makeItem(libraryId, { studioId: freshStudio, title: "Fresh" });
    await db.insert(watchLog).values({ profileId: profile, mediaItemId: old, hour: new Date("2025-01-01T10:00:00Z"), seconds: 900 });

    let body = await quests();
    expect(body.quests[0].suggestion).toMatchObject({ id: fresh, title: "Fresh" });

    // A studio already watched before the week doesn't count …
    const hour = new Date();
    hour.setUTCMinutes(0, 0, 0);
    await db.insert(watchLog).values({ profileId: profile, mediaItemId: another, hour, seconds: 900 });
    body = await quests();
    expect(body.quests[0].progress).toBe(0);

    // … a new one does, once watched for five minutes.
    await db.insert(watchLog).values({ profileId: profile, mediaItemId: fresh, hour, seconds: 120 });
    expect((await quests()).quests[0].progress).toBe(0);
    await db.update(watchLog).set({ seconds: 600 }).where(eq(watchLog.mediaItemId, fresh));
    expect((await quests()).quests[0].completedAt).toBeTruthy();
  });

  it("never suggests or counts a vault video", async () => {
    await setPicks(["new-studio"]);
    const profile = await ownerProfileId();
    const studio = await makeStudio("Vaulted Studio");
    const hidden = await makeItem(libraryId, { studioId: studio, title: "Hidden one", hiddenAt: new Date() });
    const hour = new Date();
    hour.setUTCMinutes(0, 0, 0);
    await db.insert(watchLog).values({ profileId: profile, mediaItemId: hidden, hour, seconds: 900 });
    const body = await quests();
    expect(body.quests[0].suggestion).toBeNull();
    expect(body.quests[0].progress).toBe(0);
    expect(JSON.stringify(body)).not.toContain("Hidden one");
  });

  it("is per profile", async () => {
    await setPicks(["bookmark-three"]);
    for (let i = 0; i < 4; i++) await makeItem(libraryId);
    const guest = await signInOtherProfile();
    const theirs = await quests(guest.cookie);
    expect(theirs.quests).toHaveLength(3);
    // The owner's fixed pick is still only theirs.
    expect((await quests()).quests.map((q: { id: string }) => q.id)).toEqual(["bookmark-three"]);
  });
});
