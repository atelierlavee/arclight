// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { resetDatabase, signIn, signInOtherProfile, testAccount, testApp } from "../test/harness.js";
import { linkPerformer, linkTag, makeItem, makeLibrary, makePerformer, makeTag, ownerProfileId } from "../test/fixtures.js";
import { db } from "../db/client.js";
import { fireMarks, profiles, profileTaste, tasteMoodPeriods, tasteMoods } from "../db/schema.js";
import { forgetTaste } from "./taste.js";
import { activeMood, ensureMoods, forgetMoods, setMood } from "./tasteMoods.js";

let app: FastifyInstance;
let cookie: string;
let libraryId: number;

beforeAll(async () => {
  app = await testApp();
});
beforeEach(async () => {
  await resetDatabase();
  forgetTaste();
  forgetMoods();
  cookie = await signIn();
  ({ libraryId } = await makeLibrary());
});

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
const call = (method: Method, url: string, body?: unknown, as = cookie) =>
  app.inject({ method, url, headers: { cookie: as }, ...(body !== undefined ? { payload: body as object } : {}) });
const inAnHour = () => new Date(Date.now() + 3_600_000).toISOString();
const moods = async (as = cookie) => (await call("GET", "/api/taste/moods", undefined, as)).json();
const moodId = async (name: string) => (await moods()).moods.find((m: { name: string }) => m.name === name).id as number;
const choose = async (name: string | null) =>
  call("PUT", "/api/taste/mood", { moodId: name === null ? null : await moodId(name), until: inAnHour() });
const pickIds = async () => (await call("GET", "/api/taste/picks?limit=24")).json().items.map((i: { id: number }) => i.id) as number[];

/**
 * A small library the engine already knows: three loved videos to learn
 * from, two rough ones, one with girls only, one short, and some plain ones.
 */
async function library() {
  const rough = await makeTag("Rough Sex");
  const lesbian = await makeTag("lesbian");
  await makeTag("Unrelated");
  for (const n of [1, 2, 3]) await makeItem(libraryId, { title: `Loved ${n}`, durationSeconds: 1800, rating: 5 });
  const rough1 = await makeItem(libraryId, { title: "Rough 1", durationSeconds: 1800 });
  const rough2 = await makeItem(libraryId, { title: "Rough 2", durationSeconds: 2400 });
  await linkTag(rough1, rough);
  await linkTag(rough2, rough);
  const girls = await makeItem(libraryId, { title: "Girls", durationSeconds: 1800 });
  await linkTag(girls, lesbian);
  const short = await makeItem(libraryId, { title: "Short", durationSeconds: 600 });
  const plain = [];
  for (const n of [1, 2, 3, 4]) plain.push(await makeItem(libraryId, { title: `Plain ${n}`, durationSeconds: 1800 }));
  return { rough1, rough2, girls, short, plain };
}

describe("moods", () => {
  it("makes six starters on first use, leaving out tags the library doesn't have", async () => {
    await library();
    const body = await moods();
    expect(body.moods.map((m: { name: string }) => m.name)).toEqual([
      "Slow & sensual",
      "Rough",
      "Solo",
      "Girls only",
      "Group",
      "Quickie",
    ]);
    const byName = Object.fromEntries(body.moods.map((m: { name: string }) => [m.name, m]));
    expect(byName.Rough.tags.map((t: { name: string }) => t.name)).toEqual(["Rough Sex"]);
    // Matched ignoring case.
    expect(byName["Girls only"].tags.map((t: { name: string }) => t.name)).toEqual(["lesbian"]);
    expect(byName.Solo.tags).toEqual([]);
    expect(byName.Quickie.maxMinutes).toBe(20);
    expect(body.active).toBeNull();

    // Only once: deleting them all doesn't bring them back.
    for (const m of body.moods) await call("DELETE", `/api/taste/moods/${m.id}`);
    expect((await moods()).moods).toEqual([]);
  });

  it("keeps each profile's moods its own", async () => {
    await library();
    const guest = await signInOtherProfile();
    const mine = await moodId("Rough");
    expect((await moods(guest.cookie)).moods).toHaveLength(6);
    expect((await call("PUT", "/api/taste/mood", { moodId: mine, until: inAnHour() }, guest.cookie)).statusCode).toBe(404);
    expect((await call("PATCH", `/api/taste/moods/${mine}`, { name: "Mine" }, guest.cookie)).statusCode).toBe(404);
  });

  it("lasts until its time, then reads as Any mood with its period closed", async () => {
    await library();
    expect((await choose("Rough")).json().active).toMatchObject({ name: "Rough" });
    expect((await moods()).active).toMatchObject({ name: "Rough" });

    const profile = await ownerProfileId();
    const past = new Date(Date.now() - 60_000);
    await db.update(profileTaste).set({ moodUntil: past }).where(eq(profileTaste.profileId, profile));
    expect((await moods()).active).toBeNull();
    const periods = await db.select().from(tasteMoodPeriods).where(eq(tasteMoodPeriods.profileId, profile));
    expect(periods).toHaveLength(1);
    expect(periods[0].endedAt?.getTime()).toBe(past.getTime());
  });

  it("refuses an end in the past or days away", async () => {
    await library();
    const id = await moodId("Rough");
    const at = (ms: number) => new Date(Date.now() + ms).toISOString();
    expect((await call("PUT", "/api/taste/mood", { moodId: id, until: at(-60_000) })).statusCode).toBe(400);
    expect((await call("PUT", "/api/taste/mood", { moodId: id, until: at(3 * 86_400_000) })).statusCode).toBe(400);
    expect((await call("PUT", "/api/taste/mood", { moodId: "x", until: inAnHour() })).statusCode).toBe(400);
  });

  it("keeps only videos that fit the mood, and says so; Any mood brings the rest back", async () => {
    const { rough1, rough2, girls, plain } = await library();
    expect(await pickIds()).toEqual(expect.arrayContaining([...plain, girls]));

    await choose("Rough");
    const body = (await call("GET", "/api/taste/picks?limit=24")).json();
    expect(body.mood).toMatchObject({ name: "Rough" });
    expect(body.items.map((i: { id: number }) => i.id).sort()).toEqual([rough1, rough2].sort());

    // A mood whose tags the library lacks has nothing that fits: empty, not a fall back.
    await choose("Solo");
    expect(await pickIds()).toEqual([]);

    await choose(null);
    expect(await pickIds()).toEqual(expect.arrayContaining([...plain, girls, rough1]));
  });

  it("keeps a Quickie within its length", async () => {
    const { short } = await library();
    await choose("Quickie");
    const items = (await call("GET", "/api/taste/picks?limit=24")).json().items as { id: number; durationSeconds: number }[];
    expect(items.map((i) => i.id)).toEqual([short]);
  });

  it("follows edits to a mood's tags", async () => {
    const { girls } = await library();
    const solo = await moodId("Solo");
    const lesbian = (await moods()).moods.find((m: { name: string }) => m.name === "Girls only").tags[0].id;
    await choose("Solo");
    expect(await pickIds()).toEqual([]);
    expect((await call("PATCH", `/api/taste/moods/${solo}`, { tagIds: [lesbian] })).statusCode).toBe(200);
    expect(await pickIds()).toEqual([girls]);
  });

  it("adds, renames, moves and deletes moods; deleting the one on goes back to Any mood", async () => {
    await library();
    const created = (await call("POST", "/api/taste/moods", { name: "  Late  ", tagIds: [], maxMinutes: 15 })).json();
    expect(created.moods.at(-1)).toMatchObject({ id: created.id, name: "Late", maxMinutes: 15 });
    expect((await call("POST", "/api/taste/moods", { name: "" })).statusCode).toBe(400);
    expect((await call("PATCH", `/api/taste/moods/${created.id}`, { maxMinutes: 0 })).statusCode).toBe(400);

    const moved = (await call("PATCH", `/api/taste/moods/${created.id}`, { name: "Late night", position: 0 })).json();
    expect(moved.moods.map((m: { name: string }) => m.name).slice(0, 2)).toEqual(["Late night", "Slow & sensual"]);

    await choose("Late night");
    const after = (await call("DELETE", `/api/taste/moods/${created.id}`)).json();
    expect(after.active).toBeNull();
    expect(after.moods.map((m: { name: string }) => m.name)).not.toContain("Late night");
  });

  it("takes a Not for me said in a mood as not for that mood only", async () => {
    const { rough1, rough2 } = await library();
    await choose("Rough");
    const rough = await moodId("Rough");
    const res = (await call("POST", "/api/taste/dismissals", { mediaItemId: rough1 })).json();
    expect(res.moodId).toBe(rough);
    expect(await pickIds()).toEqual([rough2]);
    expect((await call("GET", "/api/taste")).json().dismissed).toEqual([
      { id: rough1, title: "Rough 1", mood: { id: rough, name: "Rough" } },
    ]);

    await choose(null);
    expect(await pickIds()).toContain(rough1);

    // Taken back for that mood only.
    await choose("Rough");
    await call("DELETE", `/api/taste/dismissals/${rough1}?mood=${rough}`);
    expect((await pickIds()).sort()).toEqual([rough1, rough2].sort());
  });

  it("learns each mood only from what happened while it was on", async () => {
    await library();
    const profile = await ownerProfileId();
    const ava = await makePerformer("Ava");
    const bea = await makePerformer("Bea");
    const fire = async (muse: number, title: string) => {
      const id = await makeItem(libraryId, { title, durationSeconds: 1800 });
      await linkPerformer(id, muse);
      await db.insert(fireMarks).values({ profileId: profile, mediaItemId: id, positionSeconds: 30 });
    };
    await choose("Rough");
    for (const n of [1, 2, 3]) await fire(ava, `Ava ${n}`);
    await choose("Girls only");
    for (const n of [1, 2, 3]) await fire(bea, `Bea ${n}`);

    const learned = (await call("GET", "/api/taste")).json().moods as {
      name: string;
      learned: boolean;
      muses: { name: string }[];
    }[];
    const byName = Object.fromEntries(learned.map((m) => [m.name, m]));
    expect(byName.Rough).toMatchObject({ learned: true, muses: [{ name: "Ava" }] });
    expect(byName["Girls only"]).toMatchObject({ learned: true, muses: [{ name: "Bea" }] });
    expect(byName.Solo).toMatchObject({ learned: false, muses: [] });
  });

  it("clears mood periods on reset, keeping the mood that is on", async () => {
    await library();
    const profile = await ownerProfileId();
    await choose("Rough");
    await choose("Group");
    expect(await db.select().from(tasteMoodPeriods).where(eq(tasteMoodPeriods.profileId, profile))).toHaveLength(2);
    await call("POST", "/api/taste/reset");
    const periods = await db.select().from(tasteMoodPeriods).where(eq(tasteMoodPeriods.profileId, profile));
    expect(periods).toHaveLength(1);
    expect(periods[0].endedAt).toBeNull();
    expect((await moods()).active).toMatchObject({ name: "Group" });
  });

  it("names the mood on Channels' For you", async () => {
    await library();
    const forYou = async () =>
      ((await call("GET", "/api/channels")).json().channels as { key: string; label: string }[]).find((c) => c.key === "for-you");
    expect((await forYou())?.label).toBe("For you");
    await choose("Rough");
    expect((await forYou())?.label).toBe("For you · Rough");
  });

  it("never seeds, stores or applies a mood for the decoy", async () => {
    const { userId } = await testAccount();
    const [decoy] = await db.insert(profiles).values({ userId, name: "decoy", isDecoy: true }).returning();
    await ensureMoods(decoy.id);
    expect(await db.select().from(tasteMoods).where(eq(tasteMoods.profileId, decoy.id))).toEqual([]);
    const [mood] = await db.insert(tasteMoods).values({ profileId: decoy.id, name: "Planted" }).returning();
    expect(await setMood(decoy.id, mood.id, new Date(Date.now() + 60_000))).toBeNull();
    expect(await db.select().from(profileTaste).where(eq(profileTaste.profileId, decoy.id))).toEqual([]);
    expect(await activeMood(decoy.id)).toBeNull();
  });
});
