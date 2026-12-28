// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { db } from "../db/client.js";
import { activityEvents, profiles } from "../db/schema.js";
import { resetDatabase, sessionCookie, signIn, signInOtherProfile, testAccount, testApp } from "../test/harness.js";
import { makeItem, makeLibrary, makePerformer } from "../test/fixtures.js";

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

const call = (method: "GET" | "PUT", url: string, payload?: unknown, as = cookie) =>
  app.inject({ method, url, payload: payload as object, headers: { cookie: as } });
const titles = (body: { items: { title: string }[] }) => body.items.map((i) => i.title);

describe("private notes on items", () => {
  it("saves, trims, clears, and shows on the detail", async () => {
    const id = await makeItem(libraryId, { title: "Scene" });
    const res = await call("PUT", `/api/media-items/${id}/note`, { note: "  great lighting  " });
    expect(res.statusCode).toBe(200);
    expect(res.json().note).toBe("great lighting");
    expect((await call("GET", `/api/media-items/${id}`)).json().note).toBe("great lighting");

    await call("PUT", `/api/media-items/${id}/note`, { note: "   " });
    expect((await call("GET", `/api/media-items/${id}`)).json().note).toBeNull();
  });

  it("is found by search, for its own profile only", async () => {
    const id = await makeItem(libraryId, { title: "Untitled clip" });
    await makeItem(libraryId, { title: "Other" });
    await call("PUT", `/api/media-items/${id}/note`, { note: "rooftop sunset" });

    expect(titles((await call("GET", "/api/media-items?q=rooftop")).json())).toEqual(["Untitled clip"]);

    const guest = await signInOtherProfile();
    expect(titles((await call("GET", "/api/media-items?q=rooftop", undefined, guest.cookie)).json())).toEqual([]);
    expect((await call("GET", `/api/media-items/${id}`, undefined, guest.cookie)).json().note).toBeNull();
  });

  it("refuses bad bodies, notes past the limit, and unknown items", async () => {
    const id = await makeItem(libraryId);
    expect((await call("PUT", `/api/media-items/${id}/note`, { note: 5 })).statusCode).toBe(400);
    expect((await call("PUT", `/api/media-items/${id}/note`, { note: "x".repeat(10_001) })).statusCode).toBe(400);
    expect((await call("PUT", "/api/media-items/999999/note", { note: "hi" })).statusCode).toBe(404);
  });
});

describe("private notes on muses", () => {
  const suggested = async (q: string, as = cookie) =>
    ((await call("GET", `/api/search/suggestions?q=${encodeURIComponent(q)}`, undefined, as)).json() as {
      performers: { name: string }[];
    }).performers.map((p) => p.name);

  it("saves, trims, clears, and shows on the detail", async () => {
    const id = await makePerformer("Alice");
    const res = await call("PUT", `/api/performers/${id}/note`, { note: "  that red dress scene  " });
    expect(res.statusCode).toBe(200);
    expect(res.json().note).toBe("that red dress scene");
    expect((await call("GET", `/api/performers/${id}`)).json().note).toBe("that red dress scene");

    await call("PUT", `/api/performers/${id}/note`, { note: null });
    expect((await call("GET", `/api/performers/${id}`)).json().note).toBeNull();
  });

  it("logs that the note changed, never what it says", async () => {
    const id = await makePerformer("Alice");
    await call("PUT", `/api/performers/${id}/note`, { note: "secret words" });
    await call("PUT", `/api/performers/${id}/note`, { note: "" });
    const events = await db.select().from(activityEvents);
    const messages = events.filter((e) => e.type === "note").map((e) => e.message);
    expect(messages).toEqual(expect.arrayContaining(['Note on "Alice" updated', 'Note on "Alice" cleared']));
    expect(JSON.stringify(events)).not.toContain("secret words");
  });

  it("keeps each profile's note its own", async () => {
    const id = await makePerformer("Alice");
    const guest = await signInOtherProfile();

    expect((await call("PUT", `/api/performers/${id}/note`, { note: "owner's" })).statusCode).toBe(200);
    expect((await call("GET", `/api/performers/${id}`, undefined, guest.cookie)).json().note).toBeNull();
    expect((await call("PUT", `/api/performers/${id}/note`, { note: "guest's" }, guest.cookie)).statusCode).toBe(200);

    expect((await call("GET", `/api/performers/${id}`)).json().note).toBe("owner's");
    expect((await call("GET", `/api/performers/${id}`, undefined, guest.cookie)).json().note).toBe("guest's");
  });

  it("is found by search suggestions, for its own profile only", async () => {
    const id = await makePerformer("Alice");
    await makePerformer("Bella");
    await call("PUT", `/api/performers/${id}/note`, { note: "freckles and a lovely laugh" });

    expect(await suggested("freckles")).toEqual(["Alice"]);
    // The name still matches as before.
    expect(await suggested("bell")).toEqual(["Bella"]);

    const guest = await signInOtherProfile();
    expect(await suggested("freckles", guest.cookie)).toEqual([]);
  });

  it("shows the decoy nothing and lets it write nothing", async () => {
    const id = await makePerformer("Alice");
    await call("PUT", `/api/performers/${id}/note`, { note: "freckles" });

    const { userId } = await testAccount();
    const [decoy] = await db.insert(profiles).values({ userId, name: "tester", isDecoy: true }).returning();
    const decoyCookie = await sessionCookie(userId, decoy.id);

    expect(await suggested("freckles", decoyCookie)).toEqual([]);
    expect((await call("GET", `/api/performers/${id}`, undefined, decoyCookie)).statusCode).toBe(404);
    expect((await call("PUT", `/api/performers/${id}/note`, { note: "hi" }, decoyCookie)).statusCode).toBe(404);
    expect((await call("GET", `/api/performers/${id}`)).json().note).toBe("freckles");
  });

  it("refuses bad bodies, notes past the limit, and unknown muses", async () => {
    const id = await makePerformer("Alice");
    expect((await call("PUT", `/api/performers/${id}/note`, { note: 5 })).statusCode).toBe(400);
    expect((await call("PUT", `/api/performers/${id}/note`, { note: "x".repeat(10_001) })).statusCode).toBe(400);
    expect((await call("PUT", `/api/performers/${id}/note`, { note: "x".repeat(10_000) })).statusCode).toBe(200);
    expect((await call("PUT", "/api/performers/999999/note", { note: "hi" })).statusCode).toBe(404);
    expect((await call("PUT", "/api/performers/abc/note", { note: "hi" })).statusCode).toBe(404);
  });
});
