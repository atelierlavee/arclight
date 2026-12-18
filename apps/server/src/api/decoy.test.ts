// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { eq, sql } from "drizzle-orm";
import { registeredRoutes, resetDatabase, signIn, signInOtherProfile, testApp, testAccount } from "../test/harness.js";
import { linkPerformer, linkTag, makeItem, makeLibraryAt, makePerformer, makeStudio, makeTag } from "../test/fixtures.js";
import { db } from "../db/client.js";
import { activityEvents, categories, mediaItems, profiles } from "../db/schema.js";
import { DECOY_EMPTY_RESPONSES, DECOY_ROUTES, routeKey } from "../auth/ownerRoutes.js";
import { decoyProfileId } from "../auth/decoy.js";
import {
  decoyGate,
  itemReachable,
  notDecoy,
  reachableItems,
  visibleItems,
  visibleItemsSql,
} from "../library/visibility.js";
import { resetLoginAttempts } from "./auth.js";

/**
 * The decoy password must open an app that looks freshly installed: nothing
 * real anywhere it can reach, and nothing it can do to reach further.
 */

const SECRET = "Zqx"; // in every seeded name, so a leak shows up as a substring
const REAL_PASSWORD = "test-password";
const DECOY_PASSWORD = "decoy-password";

let app: FastifyInstance;
let owner: string;
let itemId: number;

beforeAll(async () => {
  app = await testApp();
});

beforeEach(async () => {
  await resetDatabase();
  resetLoginAttempts();
  owner = await signIn();
  const { libraryId } = await makeLibraryAt(`/media/${SECRET}-root`);
  const studioId = await makeStudio(`${SECRET} Studio`);
  itemId = await makeItem(libraryId, { title: `${SECRET} Scene`, studioId });
  await linkPerformer(itemId, await makePerformer(`${SECRET} Performer`));
  // Performers with no visible video are listed on purpose; that is a leak too.
  await makePerformer(`${SECRET} Lonely`);
  await linkTag(itemId, await makeTag(`${SECRET} Tag`));
  await signInOtherProfile(`${SECRET} Housemate`);
  const created = await call(owner, "POST", "/api/collections", { name: `${SECRET} Collection`, type: "manual" });
  expect(created.statusCode).toBe(201);
  await db.insert(categories).values({ slug: `${SECRET.toLowerCase()}-category`, label: `${SECRET} Category`, position: 99 });
});

function call(cookie: string | null, method: string, url: string, payload?: unknown) {
  return app.inject({
    method: method as "GET",
    url,
    headers: cookie ? { cookie } : {},
    payload: payload as object | undefined,
  });
}

async function setDecoy(password = DECOY_PASSWORD) {
  return call(owner, "PUT", "/api/auth/decoy", { password, accountPassword: REAL_PASSWORD });
}

async function login(password: string) {
  const res = await call(null, "POST", "/api/auth/login", { username: "tester", password });
  const cookie = res.cookies.find((c) => c.name === "media_session");
  return { res, cookie: cookie ? `media_session=${cookie.value}` : "" };
}

async function decoySession(): Promise<string> {
  expect((await setDecoy()).statusCode).toBe(200);
  const { res, cookie } = await login(DECOY_PASSWORD);
  expect(res.statusCode).toBe(200);
  return cookie;
}

describe("setting the decoy", () => {
  it("needs the account password and a password of its own", async () => {
    expect((await call(owner, "GET", "/api/auth/decoy")).json()).toEqual({ enabled: false });
    const wrong = await call(owner, "PUT", "/api/auth/decoy", { password: DECOY_PASSWORD, accountPassword: "nope-nope" });
    expect(wrong.statusCode).toBe(403);
    expect((await setDecoy("short")).statusCode).toBe(400);
    expect((await setDecoy(REAL_PASSWORD)).statusCode).toBe(400);
    expect((await setDecoy()).statusCode).toBe(200);
    expect((await call(owner, "GET", "/api/auth/decoy")).json()).toEqual({ enabled: true });
  });

  it("is the owner's alone", async () => {
    const { cookie } = await signInOtherProfile("guest");
    const res = await call(cookie, "PUT", "/api/auth/decoy", { password: DECOY_PASSWORD, accountPassword: REAL_PASSWORD });
    expect(res.statusCode).toBe(403);
  });

  it("keeps the real password apart from it", async () => {
    await setDecoy();
    const change = await call(owner, "POST", "/api/auth/password", {
      currentPassword: REAL_PASSWORD,
      newPassword: DECOY_PASSWORD,
    });
    expect(change.statusCode).toBe(400);
    expect(change.json().code).toBe("same_as_decoy");
  });

  it("never shows its profile to a real session", async () => {
    await setDecoy();
    const listed = (await call(owner, "GET", "/api/profiles")).json().profiles as { name: string }[];
    expect(listed).toHaveLength(2);
    const [decoy] = await db.select().from(profiles).where(eq(profiles.isDecoy, true));
    expect((await call(owner, "POST", `/api/profiles/${decoy.id}/select`)).statusCode).toBe(404);
  });

  it("does not stop a single PIN-less owner skipping the picker", async () => {
    await db.delete(profiles).where(eq(profiles.isOwner, false));
    await setDecoy();
    const { res, cookie } = await login(REAL_PASSWORD);
    expect(res.statusCode).toBe(200);
    expect((await call(cookie, "GET", "/api/auth/status")).json().profile).toMatchObject({ isOwner: true });
  });
});

it("answers fixed empty bodies only for routes it allows", () => {
  expect(Object.keys(DECOY_EMPTY_RESPONSES).filter((key) => !DECOY_ROUTES.has(key))).toEqual([]);
});

describe("signing in with the decoy", () => {
  it("lands on a profile that looks like the owner's", async () => {
    const cookie = await decoySession();
    const status = (await call(cookie, "GET", "/api/auth/status")).json();
    expect(status.user.username).toBe("tester");
    expect(status.profile.name).toBe("tester");
    expect(JSON.stringify(status)).not.toMatch(/decoy/i);
    // Shown the device's cover app, when it has a disguise; a real session never is.
    expect(status.cover).toBe(true);
    expect((await call(owner, "GET", "/api/auth/status")).json()).not.toHaveProperty("cover");
    const listed = (await call(cookie, "GET", "/api/profiles")).json().profiles as { id: number }[];
    expect(listed).toEqual([expect.objectContaining({ id: status.profile.id, name: "tester" })]);
  });

  it("is told apart only in the owner's activity log", async () => {
    await decoySession();
    const events = await db.select().from(activityEvents).where(eq(activityEvents.message, "Signed in"));
    expect(events.map((e) => (e.metadata as { decoy?: boolean }).decoy)).toEqual([true]);
  });

  it("fails like any wrong password once the decoy is removed", async () => {
    const cookie = await decoySession();
    const removed = await call(owner, "DELETE", "/api/auth/decoy", { accountPassword: REAL_PASSWORD });
    expect(removed.statusCode).toBe(200);
    expect((await call(cookie, "GET", "/api/auth/status")).json().user).toBeNull();
    expect((await login(DECOY_PASSWORD)).res.statusCode).toBe(401);
    expect(await db.select().from(profiles).where(eq(profiles.isDecoy, true))).toEqual([]);
  });

  it("cannot pick another profile", async () => {
    const cookie = await decoySession();
    const { ownerProfileId } = await testAccount();
    expect((await call(cookie, "POST", `/api/profiles/${ownerProfileId}/select`)).statusCode).toBe(404);
    // "Switch profile" answers like it worked, and changes nothing.
    expect((await call(cookie, "POST", "/api/profiles/deselect")).statusCode).toBe(200);
    expect((await call(cookie, "GET", "/api/auth/status")).json().profile).toMatchObject({ name: "tester" });
  });

  it("cannot open a real item by id", async () => {
    const cookie = await decoySession();
    expect((await call(cookie, "GET", `/api/media-items/${itemId}`)).statusCode).toBe(404);
  });

  it("finds nothing real on any route it can reach", async () => {
    const cookie = await decoySession();
    const reachable = (await registeredRoutes()).filter(
      (r) => r.method === "GET" && DECOY_ROUTES.has(routeKey(r.method, r.url)) && !r.url.includes(":"),
    );
    expect(reachable.length).toBeGreaterThan(30);
    const leaks: string[] = [];
    const broken: string[] = [];
    for (const route of reachable) {
      const res = await call(cookie, "GET", route.url);
      if (res.statusCode !== 200) broken.push(`${route.url} -> ${res.statusCode}`);
      // Lowercased too: category slugs carry the name that way.
      if (res.body.toLowerCase().includes(SECRET.toLowerCase())) leaks.push(`${route.url}: ${res.body.slice(0, 200)}`);
    }
    for (const url of ["/api/search/suggestions?q=Zqx", "/api/media-items?search=Zqx"]) {
      const res = await call(cookie, "GET", url);
      if (res.statusCode !== 200) broken.push(`${url} -> ${res.statusCode}`);
      if (res.body.includes(SECRET)) leaks.push(`${url}: ${res.body.slice(0, 200)}`);
    }
    expect(leaks).toEqual([]);
    expect(broken).toEqual([]);
  }, 20_000);

  // The guard keeps the decoy to DECOY_ROUTES; this is the second lock under
  // it, so a route let through by mistake still finds an empty library.
  it("is refused every item by the visibility rules themselves, guard or not", async () => {
    expect((await setDecoy()).statusCode).toBe(200);
    const { userId, ownerProfileId } = await testAccount();
    const decoy = (await decoyProfileId(userId))!;
    expect(decoy).not.toBeNull();

    const ids = async (profile: number, where: (p: number) => ReturnType<typeof notDecoy>) =>
      (await db.select({ id: mediaItems.id }).from(mediaItems).where(where(profile))).map((r) => r.id);
    const rawIds = async (profile: number) =>
      (await db.execute<{ id: number }>(sql`select mi.id from media_items mi where ${visibleItemsSql("mi", profile)}`)).rows.map(
        (r) => r.id,
      );
    const as = (profile: number) => ({ profile: { id: profile } }) as unknown as FastifyRequest;

    for (const rule of [visibleItems, reachableItems, notDecoy]) {
      expect(await ids(decoy, rule), rule.name).toEqual([]);
      expect(await ids(ownerProfileId, rule), rule.name).toEqual([itemId]);
    }
    expect(await rawIds(decoy)).toEqual([]);
    expect(await rawIds(ownerProfileId)).toEqual([itemId]);
    expect(await ids(decoy, (p) => decoyGate(as(p)))).toEqual([]);
    expect(await ids(ownerProfileId, (p) => decoyGate(as(p)))).toEqual([itemId]);
    expect(await itemReachable(as(decoy), itemId)).toBe(false);
    expect(await itemReachable(as(ownerProfileId), itemId)).toBe(true);
  });

  it("is not vacuous: the owner sees what the decoy does not", async () => {
    for (const url of ["/api/media-items", "/api/performers", "/api/tags", "/api/collections", "/api/library/roots", "/api/profiles"]) {
      expect((await call(owner, "GET", url)).body, url).toContain(SECRET);
    }
  });

  it("answers 404 for every route it may not use", async () => {
    const cookie = await decoySession();
    const blocked = (await registeredRoutes()).filter(
      (r) => r.method !== "HEAD" && r.url.startsWith("/api/") && !DECOY_ROUTES.has(routeKey(r.method, r.url)),
    );
    const publicPaths = new Set(["/api/auth/setup", "/api/auth/login", "/api/auth/recover", "/api/auth/recover/code", "/api/webauthn/login/options", "/api/webauthn/login", "/api/webauthn/desktop/login/options", "/api/webauthn/desktop/login", "/api/health"]);
    const wrong: string[] = [];
    for (const route of blocked) {
      if (publicPaths.has(route.url) || route.url.startsWith("/api/docs")) continue;
      const url = route.url.replace(/:[A-Za-z]+/g, "1").replace("*", "x");
      const res = await call(cookie, route.method, url, route.method === "GET" ? undefined : {});
      if (res.statusCode !== 404) wrong.push(`${route.method} ${route.url} -> ${res.statusCode}`);
    }
    expect(wrong).toEqual([]);
    // And nothing the decoy tried got to the database.
    expect((await call(owner, "GET", "/api/collections")).body).toContain(SECRET);
  }, 20_000);
});
