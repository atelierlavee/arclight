// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { db } from "../db/client.js";
import { webauthnCredentials } from "../db/schema.js";
import { resetDatabase, sessionCookie, signIn, signInOtherProfile, testAccount, testApp } from "../test/harness.js";
import { isUnlocked } from "../auth/privacyUnlock.js";
import { isVaultUnlocked } from "../auth/vaultUnlock.js";
import { keyFingerprint, signChallenge } from "./desktopUnlock.js";

const KEY = "k".repeat(64);
let app: FastifyInstance;
let cookie: string;

beforeAll(async () => {
  process.env.DESKTOP_UNLOCK_KEY = KEY;
  app = await testApp();
});
afterAll(() => {
  delete process.env.DESKTOP_UNLOCK_KEY;
});
beforeEach(async () => {
  await resetDatabase();
  cookie = await signIn();
});

const post = (url: string, payload?: object, headers: Record<string, string> = { cookie }) =>
  app.inject({ method: "POST", url, payload, headers });

const sessionId = (c: string) => c.split("=")[1];

/** Enrols this Mac for the owner, the way the app does. */
async function enrol(c = cookie, proof: object = { accountPassword: "test-password" }) {
  const options = await post("/api/webauthn/desktop/register/options", proof, { cookie: c });
  expect(options.statusCode).toBe(200);
  const signature = signChallenge(KEY, "register", options.json().challenge);
  return post("/api/webauthn/desktop/register", { signature }, { cookie: c });
}

describe("enrolling Touch ID in the Mac app", () => {
  it("needs the same proof as a passkey and stores a fingerprint of the key, not the key", async () => {
    expect((await post("/api/webauthn/desktop/register/options", {})).statusCode).toBe(403);
    expect((await enrol()).statusCode).toBe(200);
    const [row] = await db.select().from(webauthnCredentials);
    expect(row.id.startsWith("desktop:")).toBe(true);
    expect(row.publicKey).toBe(keyFingerprint(KEY));
    expect(row.publicKey).not.toContain(KEY);
    // Shown in the passkey list like any other, and refused a second time.
    const list = await app.inject({ url: "/api/webauthn/credentials", headers: { cookie } });
    expect(list.json().credentials).toHaveLength(1);
    expect((await enrol()).statusCode).toBe(409);
  });

  it("rejects a signature made without the key", async () => {
    const options = await post("/api/webauthn/desktop/register/options", { accountPassword: "test-password" });
    const forged = signChallenge("x".repeat(64), "register", options.json().challenge);
    expect((await post("/api/webauthn/desktop/register", { signature: forged })).statusCode).toBe(400);
    expect(await db.select().from(webauthnCredentials)).toHaveLength(0);
  });

  it("is kept out of WebAuthn's credential lists", async () => {
    await enrol();
    // The browser would fail on a non-base64url id; with only a desktop row
    // there is no WebAuthn passkey to offer at all.
    expect((await post("/api/webauthn/login/options", undefined, {})).statusCode).toBe(404);
    expect((await post("/api/webauthn/auth/options")).statusCode).toBe(404);
  });
});

describe("unlocking with Touch ID", () => {
  it("unlocks privacy for this session and profile only, once per challenge", async () => {
    await enrol();
    const options = await post("/api/webauthn/desktop/auth/options", { purpose: "privacy" });
    expect(options.statusCode).toBe(200);
    const signature = signChallenge(KEY, "privacy", options.json().challenge);
    const { ownerProfileId } = await testAccount();
    expect((await post("/api/webauthn/desktop/auth", { purpose: "privacy", signature })).statusCode).toBe(200);
    expect(isUnlocked(`${sessionId(cookie)}:${ownerProfileId}`)).toBe(true);
    expect(isVaultUnlocked(`${sessionId(cookie)}:${ownerProfileId}`)).toBe(false);
    // Replay.
    expect((await post("/api/webauthn/desktop/auth", { purpose: "privacy", signature })).statusCode).toBe(400);
  });

  it("does not accept a privacy signature for the vault", async () => {
    await enrol();
    await app.inject({
      method: "PUT", url: "/api/vault/pin", headers: { cookie },
      payload: { pin: "1234", accountPassword: "test-password" },
    });
    const options = await post("/api/webauthn/desktop/auth/options", { purpose: "vault" });
    expect(options.statusCode).toBe(200);
    const wrongPurpose = signChallenge(KEY, "privacy", options.json().challenge);
    expect((await post("/api/webauthn/desktop/auth", { purpose: "vault", signature: wrongPurpose })).statusCode).toBe(403);
  });

  it("will not unlock a profile that has not enrolled this Mac", async () => {
    await enrol();
    const other = await signInOtherProfile("guest", "2468");
    expect((await post("/api/webauthn/desktop/auth/options", { purpose: "privacy" }, { cookie: other.cookie })).statusCode).toBe(404);
  });

  it("ignores a row from another install, whose key differs", async () => {
    await enrol();
    await db.update(webauthnCredentials).set({ publicKey: keyFingerprint("o".repeat(64)) });
    expect((await post("/api/webauthn/desktop/auth/options", { purpose: "privacy" })).statusCode).toBe(404);
  });
});

describe("signing in with Touch ID", () => {
  it("issues a session for the enrolled account after a valid signature", async () => {
    await enrol();
    const options = await post("/api/webauthn/desktop/login/options", undefined, {});
    expect(options.statusCode).toBe(200);
    const loginCookie = String(options.headers["set-cookie"]).split(";")[0];
    const signature = signChallenge(KEY, "login", options.json().challenge);
    const result = await post("/api/webauthn/desktop/login", { signature }, { cookie: loginCookie });
    expect(result.statusCode).toBe(200);
    expect(result.json().user.username).toBe("tester");
    expect(String(result.headers["set-cookie"])).toContain("media_session=");
    expect((await post("/api/webauthn/desktop/login", { signature }, { cookie: loginCookie })).statusCode).toBe(400);
  });

  it("refuses a bad signature without a session", async () => {
    await enrol();
    const options = await post("/api/webauthn/desktop/login/options", undefined, {});
    const loginCookie = String(options.headers["set-cookie"]).split(";")[0];
    const result = await post("/api/webauthn/desktop/login", { signature: "0".repeat(64) }, { cookie: loginCookie });
    expect(result.statusCode).toBe(401);
    expect(String(result.headers["set-cookie"])).not.toContain("media_session=");
  });
});

describe("outside the Mac app", () => {
  it("answers 404 when the server has no desktop key", async () => {
    delete process.env.DESKTOP_UNLOCK_KEY;
    try {
      expect((await post("/api/webauthn/desktop/login/options", undefined, {})).statusCode).toBe(404);
      const { userId, ownerProfileId } = await testAccount();
      const c = await sessionCookie(userId, ownerProfileId);
      expect((await post("/api/webauthn/desktop/auth/options", { purpose: "privacy" }, { cookie: c })).statusCode).toBe(404);
    } finally {
      process.env.DESKTOP_UNLOCK_KEY = KEY;
    }
  });
});
