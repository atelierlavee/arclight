// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { and, eq, like } from "drizzle-orm";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { autoSelectProfile, createSession } from "../auth/sessions.js";
import { setSessionCookie } from "./auth.js";
import { getVaultPinHash, unlockVault } from "../auth/vaultUnlock.js";
import { profileId, unlockKey } from "../auth/profileContext.js";
import { proveProfile } from "../auth/profileProof.js";
import { markUnlocked } from "../auth/privacyUnlock.js";
import { sweeper } from "../auth/sweep.js";
import { db } from "../db/client.js";
import { logActivity } from "../activity/log.js";
import { users, webauthnCredentials } from "../db/schema.js";
import { DESKTOP_ID_PREFIX } from "../auth/desktopCredential.js";

/**
 * Touch ID in the Mac app, standing in for passkeys.
 *
 * An unsigned app cannot use WebAuthn's platform authenticator: macOS only
 * offers Touch ID passkeys to apps signed with a paid developer identity. The
 * app's main process *can* ask for a fingerprint directly, though
 * (systemPreferences.promptTouchID), and it shares a secret with this server:
 * DESKTOP_UNLOCK_KEY, generated per install and passed in the environment.
 *
 * So the ceremony mirrors WebAuthn's shape: the server issues a challenge,
 * the page hands it to the app, the app asks for a fingerprint and returns
 * HMAC(key, purpose:challenge), and the server checks the HMAC. The key never
 * reaches the page, so the page alone cannot forge an unlock — only a
 * successful fingerprint in the main process produces a valid answer.
 *
 * Enrolment works like a passkey's: a row in webauthn_credentials, per
 * profile, added only with the same proof a passkey needs. That keeps every
 * rule built on "this profile has a passkey" (privacyIsConfigured, the
 * credentials list, removing one) working unchanged. Its id starts with
 * DESKTOP_ID_PREFIX, which the WebAuthn routes skip, and its public_key holds
 * a fingerprint of the key, so a row restored into a different install (with
 * a different key) is inert rather than trusted.
 */


type Purpose = "privacy" | "vault" | "register" | "login";

const CHALLENGE_TTL_MS = 120_000;
const LOGIN_COOKIE = "desktop_login";
const challenges = new Map<string, { value: string; expires: number }>();
const sweepChallenges = sweeper(challenges, (entry, now) => entry.expires <= now);

function desktopKey(): string | null {
  const key = process.env.DESKTOP_UNLOCK_KEY;
  return key && key.length >= 32 ? key : null;
}

/** What a credential row stores: identifies the key without revealing it. */
export function keyFingerprint(key: string): string {
  return createHash("sha256").update(`arc-light-desktop:${key}`).digest("base64");
}

/** The answer the app's main process gives after a successful fingerprint. */
export function signChallenge(key: string, purpose: Purpose, challenge: string): string {
  return createHmac("sha256", key).update(`${purpose}:${challenge}`).digest("hex");
}

function signatureOk(key: string, purpose: Purpose, challenge: string, signature: unknown): boolean {
  if (typeof signature !== "string" || !/^[0-9a-f]{64}$/.test(signature)) return false;
  const expected = Buffer.from(signChallenge(key, purpose, challenge), "hex");
  return timingSafeEqual(expected, Buffer.from(signature, "hex"));
}

function issue(slot: string): string {
  sweepChallenges();
  const value = randomBytes(32).toString("hex");
  challenges.set(slot, { value, expires: Date.now() + CHALLENGE_TTL_MS });
  return value;
}

function take(slot: string): string | null {
  const entry = challenges.get(slot);
  // Single use, as WebAuthn's are.
  challenges.delete(slot);
  if (!entry || entry.expires < Date.now()) return null;
  return entry.value;
}

/** This install's Touch ID rows for the current profile. */
async function ownRows(request: FastifyRequest, key: string) {
  return db
    .select({ id: webauthnCredentials.id })
    .from(webauthnCredentials)
    .where(
      and(
        like(webauthnCredentials.id, `${DESKTOP_ID_PREFIX}%`),
        eq(webauthnCredentials.userId, request.user!.id),
        eq(webauthnCredentials.profileId, profileId(request)),
        eq(webauthnCredentials.publicKey, keyFingerprint(key)),
      ),
    );
}

const NOT_DESKTOP = { error: "Touch ID unlock is only available in the Arc Light Mac app" };

export async function desktopUnlockRoutes(app: FastifyInstance): Promise<void> {
  // --- enrolling this Mac for the current profile -------------------------

  app.post<{ Body: { accountPassword?: string; profilePin?: string } | undefined }>(
    "/api/webauthn/desktop/register/options",
    async (request, reply) => {
      const key = desktopKey();
      if (!key) return reply.code(404).send(NOT_DESKTOP);
      if (!request.user) return reply.code(401).send({ error: "Not signed in" });
      // The same proof a passkey needs, for the same reason (see webauthn.ts).
      const failure = await proveProfile(request, request.body ?? {}, { requirePin: true });
      if (failure) return reply.code(403).send(failure);
      return { challenge: issue(`register:${unlockKey(request)}`) };
    },
  );

  app.post<{ Body: { signature?: unknown; label?: string } | undefined }>(
    "/api/webauthn/desktop/register",
    async (request, reply) => {
      const key = desktopKey();
      if (!key) return reply.code(404).send(NOT_DESKTOP);
      if (!request.user) return reply.code(401).send({ error: "Not signed in" });
      const challenge = take(`register:${unlockKey(request)}`);
      if (!challenge) return reply.code(400).send({ error: "That took too long — try again" });
      if (!signatureOk(key, "register", challenge, request.body?.signature)) {
        return reply.code(400).send({ error: "That didn't verify" });
      }
      if ((await ownRows(request, key)).length > 0) {
        return reply.code(409).send({ error: "This Mac is already set up — it's in the list above." });
      }
      const label = (request.body?.label ?? "This Mac (Touch ID)").slice(0, 60);
      await db.insert(webauthnCredentials).values({
        id: `${DESKTOP_ID_PREFIX}${randomBytes(16).toString("hex")}`,
        userId: request.user.id,
        profileId: profileId(request),
        publicKey: keyFingerprint(key),
        counter: 0,
        label,
      });
      await logActivity("account", `Passkey added: ${label}`, {
        label,
        profile: request.profile?.name ?? null,
      });
      return { ok: true };
    },
  );

  // --- unlocking privacy or the vault -------------------------------------

  app.post<{ Body: { purpose?: string } | undefined }>(
    "/api/webauthn/desktop/auth/options",
    async (request, reply) => {
      const key = desktopKey();
      if (!key) return reply.code(404).send(NOT_DESKTOP);
      if (!request.user) return reply.code(401).send({ error: "Not signed in" });
      const purpose = request.body?.purpose ?? "privacy";
      if (purpose !== "privacy" && purpose !== "vault") {
        return reply.code(400).send({ error: "Invalid unlock purpose" });
      }
      if (purpose === "vault" && !(await getVaultPinHash(profileId(request)))) {
        return reply.code(400).send({ error: "Set a vault PIN first" });
      }
      if ((await ownRows(request, key)).length === 0) {
        return reply.code(404).send({ error: "No passkey registered" });
      }
      return { challenge: issue(`${purpose}:${unlockKey(request)}`) };
    },
  );

  app.post<{ Body: { purpose?: string; signature?: unknown } | undefined }>(
    "/api/webauthn/desktop/auth",
    async (request, reply) => {
      const key = desktopKey();
      if (!key) return reply.code(404).send(NOT_DESKTOP);
      if (!request.user) return reply.code(401).send({ error: "Not signed in" });
      const purpose = request.body?.purpose ?? "privacy";
      if (purpose !== "privacy" && purpose !== "vault") {
        return reply.code(400).send({ error: "Invalid unlock purpose" });
      }
      const what = purpose === "vault" ? "Vault" : "Privacy lock";
      const log = request.profile?.isOwner
        ? (message: string) => logActivity(purpose, message, { method: "passkey" })
        : async () => {};
      const challenge = take(`${purpose}:${unlockKey(request)}`);
      if (!challenge) return reply.code(400).send({ ok: false, error: "That took too long — try again" });
      // Enrolment is checked again here, not only at options time: the row
      // could have been removed in between.
      const enrolled = (await ownRows(request, key)).length > 0;
      if (!enrolled || !signatureOk(key, purpose, challenge, request.body?.signature)) {
        await log(`Failed ${what.toLowerCase()} unlock attempt with a passkey`);
        return reply.code(403).send({ ok: false, error: "That didn't verify" });
      }
      if (purpose === "vault") unlockVault(unlockKey(request)!);
      else markUnlocked(unlockKey(request)!);
      await log(`${what} unlocked with a passkey`);
      return { ok: true };
    },
  );

  // --- signing in ---------------------------------------------------------

  app.post("/api/webauthn/desktop/login/options", async (request, reply) => {
    const key = desktopKey();
    if (!key) return reply.code(404).send(NOT_DESKTOP);
    const rows = await db
      .select({ id: webauthnCredentials.id })
      .from(webauthnCredentials)
      .where(
        and(
          like(webauthnCredentials.id, `${DESKTOP_ID_PREFIX}%`),
          eq(webauthnCredentials.publicKey, keyFingerprint(key)),
        ),
      );
    if (rows.length === 0) {
      return reply.code(404).send({
        error: "Touch ID isn't set up. Sign in with your password and set it up in Settings.",
      });
    }
    const id = randomBytes(32).toString("hex");
    const previous = request.cookies[LOGIN_COOKIE];
    if (previous) challenges.delete(`login:${previous}`);
    const challenge = issue(`login:${id}`);
    reply.setCookie(LOGIN_COOKIE, id, {
      path: "/api/webauthn/desktop/login",
      httpOnly: true,
      sameSite: "strict",
      maxAge: CHALLENGE_TTL_MS / 1000,
    });
    return { challenge };
  });

  app.post<{ Body: { signature?: unknown } | undefined }>(
    "/api/webauthn/desktop/login",
    async (request, reply) => {
      const key = desktopKey();
      if (!key) return reply.code(404).send(NOT_DESKTOP);
      const id = request.cookies[LOGIN_COOKIE];
      reply.clearCookie(LOGIN_COOKIE, { path: "/api/webauthn/desktop/login" });
      const challenge = id ? take(`login:${id}`) : null;
      if (!challenge) return reply.code(400).send({ error: "That took too long — try again" });
      const [row] = await db
        .select({ userId: webauthnCredentials.userId, label: webauthnCredentials.label })
        .from(webauthnCredentials)
        .where(
          and(
            like(webauthnCredentials.id, `${DESKTOP_ID_PREFIX}%`),
            eq(webauthnCredentials.publicKey, keyFingerprint(key)),
          ),
        );
      const [user] = row ? await db.select().from(users).where(eq(users.id, row.userId)) : [];
      if (!row || !user || !signatureOk(key, "login", challenge, request.body?.signature)) {
        await logActivity("account", `Failed passkey sign-in attempt from ${request.ip}`, {
          ip: request.ip,
          method: "passkey",
        });
        return reply.code(401).send({ error: "That didn't verify" });
      }
      const sessionId = await createSession(user.id, await autoSelectProfile(user.id));
      setSessionCookie(reply, sessionId, request.protocol === "https");
      await logActivity("account", "Signed in with a passkey", {
        username: user.username,
        ip: request.ip,
        method: "passkey",
        passkey: row.label,
      });
      return { user: { id: user.id, username: user.username } };
    },
  );
}
