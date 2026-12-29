// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import {
  registeredRoutes,
  resetDatabase,
  sessionCookie,
  signIn,
  testAccount,
  testApp,
  type RegisteredRoute,
} from "../test/harness.js";
import { ownerProfileId } from "../test/fixtures.js";
import { db } from "../db/client.js";
import { profileSettings } from "../db/schema.js";
import { hashPassword } from "../auth/passwords.js";
import { PUBLIC_API_PATHS } from "../auth/guard.js";
import { PROFILE_OPTIONAL_ROUTES } from "../auth/ownerRoutes.js";

/** Signs the test user in (creating it and its owner profile) and returns its ids. */
async function testAccountAfterSignIn() {
  await signIn();
  return testAccount();
}

/**
 * Rules every route has to follow, checked against every route that exists.
 *
 * The per-feature tests (hiddenLeaks, guard, backups...) pin the bugs that
 * were found. These sweep the route table instead, so a route added next
 * month that forgets the session check or deletes without the privacy
 * credential fails here even though nobody wrote a test for it.
 * Where a route is deliberately different, it is named below with the reason
 * — so making an exception is a decision someone writes down, not an
 * accident nobody notices.
 */

let app: FastifyInstance;
let routes: RegisteredRoute[];

beforeAll(async () => {
  app = await testApp();
  routes = (await registeredRoutes()).filter((r) => r.url.startsWith("/api"));
});

const key = (r: RegisteredRoute) => `${r.method} ${r.url}`;

/** Plausible values for a route's params — enough to reach the router's match. */
function fillParams(url: string, values: Record<string, string> = {}): string {
  return url
    .replace(/:(\w+)/g, (_, name: string) => values[name] ?? PLACEHOLDER[name] ?? "1")
    .replace(/\*$/, "index.html");
}
const PLACEHOLDER: Record<string, string> = {
  name: "arc-light-backup.tar.gz",
  slug: "video",
  kind: "video",
};

// ---------------------------------------------------------------------------
// 1. Authentication
// ---------------------------------------------------------------------------

/**
 * The routes an anonymous visitor may reach. Repeated here rather than read
 * back from the guard so that making a route public takes two edits — the
 * guard and this list — and the second one is in a file a reviewer reads.
 */
const EXPECTED_PUBLIC = [
  "/api/auth/status",
  "/api/auth/setup",
  "/api/auth/login",
  "/api/auth/logout",
  // Forgot password: a code from the authenticator app or the server machine.
  "/api/auth/recover",
  "/api/auth/recover/code",
  "/api/webauthn/login/options",
  "/api/webauthn/login",
  "/api/webauthn/desktop/login/options",
  "/api/webauthn/desktop/login",
  "/api/health",
];

describe("every /api route needs a session", () => {
  beforeAll(async () => {
    await resetDatabase();
  });

  it("the public allow-list is exactly the expected one", () => {
    expect([...PUBLIC_API_PATHS].sort()).toEqual([...EXPECTED_PUBLIC].sort());
  });

  it("every public entry names a route that exists", () => {
    const urls = new Set(routes.map((r) => r.url));
    for (const url of EXPECTED_PUBLIC) expect(urls.has(url), url).toBe(true);
  });

  it("collected a plausible number of routes", () => {
    // Guards against the hook silently collecting nothing, which would make
    // every sweep below pass vacuously.
    expect(routes.length).toBeGreaterThan(100);
  });

  it("refuses every non-public route without a session, in plain and encoded spellings", async () => {
    const failures: string[] = [];
    for (const route of routes) {
      if (PUBLIC_API_PATHS.has(route.url)) continue;
      const url = fillParams(route.url);
      for (const spelling of [url, url.replace(/^\/api/, "/%61pi")]) {
        const res = await app.inject({
          method: route.method as "GET",
          url: spelling,
          ...(["POST", "PUT", "PATCH"].includes(route.method) ? { payload: {} } : {}),
        });
        if (res.statusCode !== 401) failures.push(`${route.method} ${spelling} -> ${res.statusCode}`);
      }
    }
    expect(failures).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// 1b. Signed in, no profile picked: only the picker answers
// ---------------------------------------------------------------------------

/**
 * What a session may do between signing in and picking a profile. Repeated
 * from the guard's table (auth/ownerRoutes.ts) for the same reason as the
 * public list above: widening it takes two edits.
 */
const EXPECTED_PROFILE_OPTIONAL = [
  "GET /api/auth/status",
  "POST /api/auth/logout",
  "GET /api/profiles",
  "POST /api/profiles/:id/select",
];

describe("every signed-in /api route needs a profile", () => {
  let cookie: string;

  beforeAll(async () => {
    await resetDatabase();
    const { userId } = await testAccountAfterSignIn();
    cookie = await sessionCookie(userId, null);
  });

  it("the no-profile allow-list is exactly the expected one", () => {
    expect([...PROFILE_OPTIONAL_ROUTES].sort()).toEqual([...EXPECTED_PROFILE_OPTIONAL].sort());
  });

  it("answers 409 profile_required everywhere else, in plain and encoded spellings", async () => {
    const failures: string[] = [];
    for (const route of routes) {
      if (PUBLIC_API_PATHS.has(route.url)) continue;
      // HEAD is served by, and judged as, the GET route.
      const method = route.method === "HEAD" ? "GET" : route.method;
      if (PROFILE_OPTIONAL_ROUTES.has(`${method} ${route.url}`)) continue;
      const url = fillParams(route.url);
      for (const spelling of [url, url.replace(/^\/api/, "/%61pi")]) {
        const res = await app.inject({
          method: route.method as "GET",
          url: spelling,
          headers: { cookie },
          ...(["POST", "PUT", "PATCH"].includes(route.method) ? { payload: {} } : {}),
        });
        // HEAD answers carry no body; the status is the whole answer.
        const code =
          res.statusCode !== 409 ? undefined : route.method === "HEAD" ? "profile_required" : res.json().code;
        if (code !== "profile_required") failures.push(`${route.method} ${spelling} -> ${res.statusCode}`);
      }
    }
    expect(failures).toEqual([]);
  });

  it("is not vacuous: the picker itself answers", async () => {
    const res = await app.inject({ method: "GET", url: "/api/profiles", headers: { cookie } });
    expect(res.statusCode).toBe(200);
    expect(res.json().profiles).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// 2. Destructive routes need the privacy credential
// ---------------------------------------------------------------------------

/**
 * Every DELETE route, sorted into the two answers it can have. A new DELETE
 * fails "is classified" until it is put in one of them.
 *
 * `gated` gives the request to send — a query string where only one form of
 * the route destroys anything.
 */
const GATED_DELETES: Record<string, string> = {
  "/api/activity": "/api/activity",
  "/api/backups/:name": "/api/backups/arc-light-backup.tar.gz",
  // Purging a folder's records; removing the folder alone is reversible
  // (its items come back when it is re-added), see the allow-list.
  "/api/library/roots/:id": "/api/library/roots/1?deleteData=true",
  // A passkey is a privacy credential. Removing the last one switches the
  // privacy gate off for every route in this list, so it needs proving too.
  "/api/webauthn/credentials/:id": "/api/webauthn/credentials/abc",
};

/** DELETEs that need no privacy credential, each with why. */
const UNGATED_DELETES: Record<string, string> = {
  "/api/fire-marks/:id": "one fire mark the user made; no library record or history goes",
  "/api/cuts/:id": "one of this profile's own cuts; that part of the video plays again, nothing is removed",
  "/api/taste/dismissals/:id": "takes back a Not for me; only a suggestion comes back, nothing is removed",
  "/api/taste/moods/:id": "one of this profile's own moods and when it was on; nothing in the library is touched",
  "/api/collections/:id": "a hand-made grouping; the items themselves are untouched",
  "/api/collections/:id/items/:mediaItemId": "takes an item out of a collection, not the library",
  "/api/performers/:id/image": "custom artwork; the performer and their links stay",
  "/api/media-items/:id/thumbnail": "custom artwork; falls back to the generated thumbnail",
  "/api/series/:id/cover": "owner only (ownerRoutes.ts); custom artwork, falls back to the episode stills",
  "/api/transcodes/:sessionId": "stops this profile's temporary transcode; nothing stored is touched",
  "/api/media-items/:id/o": "takes back the viewer's own most recent O-count; per profile, the item is untouched",
  "/api/continue-watching":
    "resets resume positions only; play counts and completion are kept (see playback.ts)",
  "/api/ai/chats/:id": "one of this profile's own Ask chats; nothing in the library is touched",
  "/api/ai/chats": "all of this profile's own Ask chats; nothing in the library is touched",
  "/api/ai/memories/:id": "one line this profile asked Ask to remember; nothing in the library is touched",
  "/api/ai/memories": "all of this profile's own Ask memories; nothing in the library is touched",
  "/api/auth/decoy":
    "owner only (ownerRoutes.ts) and needs the account password; turns the decoy password off, nothing in the library is touched",
  "/api/profiles/:id":
    "owner only (ownerRoutes.ts) behind a typed confirmation; removes one profile and its own history, never a library record",
};

/** Non-DELETE routes that destroy or hand out the whole library. */
const GATED_OTHERS: { method: "GET" | "POST"; url: string; payload?: object }[] = [
  { method: "POST", url: "/api/backups/arc-light-backup.tar.gz/restore" },
  { method: "GET", url: "/api/backups/arc-light-backup.tar.gz" },
  { method: "POST", url: "/api/library/cleanup" },
  { method: "GET", url: "/api/missing" },
  { method: "POST", url: "/api/missing/forget", payload: { ids: [1] } },
  { method: "POST", url: "/api/missing/forget-all" },
];

describe("destructive routes need the privacy credential", () => {
  let cookie: string;

  beforeEach(async () => {
    await resetDatabase();
    cookie = await signIn();
    await db.insert(profileSettings).values({
      profileId: await ownerProfileId(),
      key: "privacy",
      value: { passwordHash: await hashPassword("correct horse") },
    });
  });

  it("every DELETE route is classified", () => {
    const deletes = routes.filter((r) => r.method === "DELETE").map((r) => r.url);
    const unclassified = deletes.filter((u) => !(u in GATED_DELETES) && !(u in UNGATED_DELETES));
    expect(unclassified).toEqual([]);
    // And no stale entries: a classification for a route that is gone hides
    // nothing today, but would silently cover a different route later.
    const stale = [...Object.keys(GATED_DELETES), ...Object.keys(UNGATED_DELETES)].filter(
      (u) => !deletes.includes(u),
    );
    expect(stale).toEqual([]);
  });

  it("refuses every gated route while privacy is locked", async () => {
    const requests = [
      ...Object.values(GATED_DELETES).map((url) => ({ method: "DELETE" as const, url })),
      ...GATED_OTHERS,
    ];
    const wrong: string[] = [];
    for (const { method, url, ...rest } of requests) {
      const res = await app.inject({
        method,
        url,
        headers: { cookie },
        ...("payload" in rest ? { payload: rest.payload } : {}),
      });
      const code = res.statusCode === 403 ? res.json().code : undefined;
      if (code !== "privacy_locked") wrong.push(`${method} ${url} -> ${res.statusCode} ${res.body}`);
    }
    expect(wrong).toEqual([]);
  });

  it("lets them through once unlocked — so the 403s above are the gate", async () => {
    const unlock = await app.inject({
      method: "POST",
      url: "/api/privacy/unlock",
      headers: { cookie },
      payload: { password: "correct horse" },
    });
    expect(unlock.statusCode).toBe(200);
    for (const url of ["/api/activity", "/api/webauthn/credentials/abc"]) {
      const res = await app.inject({ method: "DELETE", url, headers: { cookie } });
      expect(res.statusCode, url).toBe(200);
    }
  });
});
