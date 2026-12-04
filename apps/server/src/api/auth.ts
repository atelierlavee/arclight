// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { randomBytes } from "node:crypto";
import { and, eq, ne, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyReply } from "fastify";
import { db } from "../db/client.js";
import { logActivity } from "../activity/log.js";
import { profiles, sessions, users } from "../db/schema.js";
import { hashPassword, MIN_PASSWORD_LENGTH, verifyPassword } from "../auth/passwords.js";
import { isDecoyPassword, removeDecoyPassword, setDecoyPassword, syncDecoyProfile } from "../auth/decoy.js";
import { accountPasswordOk, proveIdentity } from "../auth/profileProof.js";
import { serialized } from "../auth/serialize.js";
import { clearResetCode, consumeResetCode, issueResetCode } from "../auth/resetCode.js";
import { generateTotpSecret, totpUri, verifyTotp } from "../auth/totp.js";
import { getDisguise } from "../library/disguise.js";

/** The disguise as the status carries it, or nothing at all when there is none. */
async function tabLook(): Promise<{ tab?: { kind: string; name?: string } }> {
  const disguise = await getDisguise();
  if (disguise.kind === "none") return {};
  return {
    tab: {
      kind: disguise.kind,
      ...(disguise.kind === "custom" ? { name: disguise.customName } : {}),
    },
  };
}
import {
  autoSelectProfile,
  createSession,
  destroySession,
  hasAnyUser,
  setPrivateViewing,
  SESSION_COOKIE,
  SESSION_MAX_AGE_SECONDS,
} from "../auth/sessions.js";

// Deliberately vague: distinguishing "no such user" from "wrong password"
// tells an attacker which usernames exist.
const INVALID_CREDENTIALS = "Incorrect username or password";
const SAME_AS_DECOY = "That's your decoy password. Choose a different one, or remove the decoy first.";

// Enough to make online guessing useless without ever locking you out for
// long. Keyed in memory: a single-instance app, and losing the counter on
// restart is not worth a table.
//
// A sliding window rather than a fixed one: each failure ages out on its own
// fifteen minutes after it happened, so a lockout always ends a fixed time
// after the guessing stops, and an attacker cannot line a burst up against a
// window boundary to get twice the budget.
const MAX_ATTEMPTS = 10;
const ATTEMPT_WINDOW_MS = 15 * 60 * 1000;
const attempts = new Map<string, number[]>();

// Keyed by IP, but without a trusted proxy (see trustProxySetting in
// buildApp) request.ip is often the Docker bridge gateway for every client,
// so the per-IP limit is in practice already global. This backstop is what
// still holds when it is not — with TRUST_PROXY on, or several addresses —
// so spreading guesses across addresses buys a bounded number of them.
const GLOBAL_KEY = "*";
const MAX_GLOBAL_ATTEMPTS = 50;

function recent(key: string, now: number): number[] {
  const kept = (attempts.get(key) ?? []).filter((at) => now - at < ATTEMPT_WINDOW_MS);
  if (kept.length === 0) attempts.delete(key);
  else attempts.set(key, kept);
  return kept;
}

/** Seconds until another attempt is allowed, or 0 when one is allowed now. */
function retryAfterSeconds(ip: string): number {
  const now = Date.now();
  // Swept on every check: the map is keyed by caller-controlled addresses,
  // so it must not keep keys whose failures have all aged out.
  for (const key of attempts.keys()) recent(key, now);
  let wait = 0;
  for (const [key, limit] of [[ip, MAX_ATTEMPTS], [GLOBAL_KEY, MAX_GLOBAL_ATTEMPTS]] as const) {
    const failures = recent(key, now);
    if (failures.length >= limit) {
      // The window reopens when enough of the oldest failures have aged out
      // to bring the count back under the limit.
      const reopensAt = failures[failures.length - limit] + ATTEMPT_WINDOW_MS;
      wait = Math.max(wait, reopensAt - now);
    }
  }
  return Math.ceil(wait / 1000);
}

// A hash of a random password nobody knows, checked whenever there is no real
// hash to check, so every sign-in costs the same two scrypt runs.
let timingDummy: Promise<string> | null = null;
function timingDummyHash(): Promise<string> {
  timingDummy ??= hashPassword(randomBytes(16).toString("hex"));
  return timingDummy;
}

function recordFailure(ip: string): void {
  const now = Date.now();
  for (const [key, limit] of [[ip, MAX_ATTEMPTS], [GLOBAL_KEY, MAX_GLOBAL_ATTEMPTS]] as const) {
    // Capped at the limit: past it only the newest timestamps matter, and an
    // uncapped list is memory an attacker gets to allocate.
    attempts.set(key, [...recent(key, now), now].slice(-limit));
  }
}

/** Test hook: the counters are process-wide, so suites reset them between cases. */
export function resetLoginAttempts(): void {
  attempts.clear();
}

// Any fixed 64-bit key, shared by every first-run setup request. Only setup
// takes it, so it cannot contend with anything else.
const SETUP_LOCK_KEY = 0x41524331; // "ARC1"

export function setSessionCookie(reply: FastifyReply, sessionId: string, secure: boolean): void {
  reply.setCookie(SESSION_COOKIE, sessionId, {
    path: "/",
    // The cookie is never read by JavaScript, so httpOnly costs nothing and
    // takes XSS-driven session theft off the table.
    httpOnly: true,
    // lax still sends the cookie on top-level navigation, so opening the app
    // from a bookmark works, while blocking cross-site form posts.
    sameSite: "lax",
    // Only when actually served over TLS — a secure cookie on plain http
    // would be dropped, locking you out of a LAN deployment.
    secure,
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
}

export async function authRoutes(app: FastifyInstance): Promise<void> {
  // Lets the frontend decide between the setup screen, the login screen and
  // the app without guessing from a 401.
  app.get("/api/auth/status", async (request) => {
    let profile = null;
    if (request.profile) {
      const [row] = await db.select().from(profiles).where(eq(profiles.id, request.profile.id));
      if (row) {
        profile = {
          id: row.id,
          name: row.name,
          firstName: row.firstName,
          lastName: row.lastName,
          color: row.color,
          isOwner: row.isOwner,
          hasPin: row.pinHash !== null,
        };
      }
    }
    // Never the session id: the cookie is httpOnly so page scripts can't read
    // it, and echoing it here would hand it to any script that can call this.
    const user = request.user
      ? { id: request.user.id, username: request.user.username }
      : null;
    // Which ways back in "Forgot password?" can offer. Whether an
    // authenticator is set up is all it says — never anything about it.
    const [account] = await db.select({ totpSecret: users.totpSecret }).from(users).limit(1);
    const recovery = { authenticator: Boolean(account?.totpSecret) };
    // `profile` null with a user means "show the picker".
    return {
      needsSetup: !(await hasAnyUser()),
      user,
      profile,
      recovery,
      privateViewing: request.user?.privateViewing ?? false,
      // A decoy session (auth/decoy.ts) is shown the device's cover app, if
      // it has a disguise, instead of an empty library. Only ever present on
      // a decoy session, so a real one's answer is unchanged.
      ...(request.profile?.isDecoy ? { cover: true } : {}),
      // How the tab and the sign-in, lock and cover screens present the app
      // (library/disguise.ts). Here because every screen asks for this,
      // before sign-in too, and a new device has to be disguised from its
      // first page.
      ...(await tabLook()),
    };
  });

  app.post<{ Body: { username?: string; password?: string } }>(
    "/api/auth/setup",
    async (request, reply) => {
      // Closes permanently the moment an account exists, so this can't be
      // used to add a second admin later. Checked here as a fast path; the
      // check that actually decides is the locked one below.
      if (await hasAnyUser()) {
        reply.code(409);
        return { error: "An account already exists" };
      }

      const username = typeof request.body.username === "string" ? request.body.username.trim() : "";
      const password = typeof request.body.password === "string" ? request.body.password : "";
      if (!username) {
        reply.code(400);
        return { error: "Username is required" };
      }
      if (password.length < MIN_PASSWORD_LENGTH) {
        reply.code(400);
        return { error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters` };
      }

      // Hashed outside the transaction: scrypt is the slow part, and holding
      // the lock through it would only make concurrent setups queue longer.
      const passwordHash = await hashPassword(password);

      // Check-then-insert is a race on its own — two setup requests landing
      // together both see no user and both insert, and the second admin is
      // exactly what the check exists to prevent. The usernames differ, so
      // no unique constraint catches it. A transaction-scoped advisory lock
      // serialises setups: the second waits, then sees the first's row.
      const user = await db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(${SETUP_LOCK_KEY}::bigint)`);
        const [existing] = await tx.select({ id: users.id }).from(users).limit(1);
        if (existing) return null;
        const [created] = await tx.insert(users).values({ username, passwordHash }).returning();
        // The owner profile is born with the account, in the same
        // transaction: an account without one could never manage its own
        // library, and nothing else is allowed to create an owner.
        const [owner] = await tx
          .insert(profiles)
          .values({ userId: created.id, name: username, isOwner: true })
          .returning({ id: profiles.id });
        return { ...created, ownerProfileId: owner.id };
      });
      if (!user) {
        reply.code(409);
        return { error: "An account already exists" };
      }

      // Straight in as the owner: the account was created a moment ago and
      // the owner profile is the only one there is.
      const sessionId = await createSession(user.id, user.ownerProfileId);
      setSessionCookie(reply, sessionId, request.protocol === "https");
      await logActivity("account", `Account "${user.username}" created`, { username: user.username });
      return { user: { id: user.id, username: user.username } };
    }
  );

  app.post<{ Body: { username?: string; password?: string } }>(
    "/api/auth/login",
    async (request, reply) => serialized("login", async () => {
      const ip = request.ip;
      // Checked before the password is even looked at, so a locked-out
      // guess costs nothing and reveals nothing.
      const wait = retryAfterSeconds(ip);
      if (wait > 0) {
        reply.code(429).header("Retry-After", String(wait));
        return { error: "Too many attempts. Try again in a few minutes.", retryAfterSeconds: wait };
      }

      const username = typeof request.body.username === "string" ? request.body.username.trim() : "";
      const password = typeof request.body.password === "string" ? request.body.password : "";

      const [user] = await db.select().from(users).where(eq(users.username, username));
      // An unknown user is checked against a throwaway hash, so the response
      // takes as long as a wrong password and doesn't reveal which usernames
      // exist. Both the real and the decoy password are always checked (the
      // throwaway hash standing in for a decoy that isn't set), so neither
      // the time taken nor anything else tells which one matched.
      const realMatches = await verifyPassword(password, user?.passwordHash ?? (await timingDummyHash()));
      const decoyMatches = await verifyPassword(password, user?.decoyPasswordHash ?? (await timingDummyHash()));
      const ok = user !== undefined && (realMatches || (decoyMatches && user.decoyPasswordHash !== null));

      if (!ok) {
        recordFailure(ip);
        // Never the attempted username: it may be a password typed into the
        // wrong box.
        await logActivity("account", `Failed sign-in attempt from ${ip}`, { ip, method: "password" });
        reply.code(401);
        return { error: INVALID_CREDENTIALS };
      }

      attempts.delete(ip);
      // The real password wins if both somehow match; they are kept apart
      // when either is set, so that is only a belt-and-braces ordering.
      const decoy = !realMatches;
      const profileId = decoy ? await syncDecoyProfile(user.id) : await autoSelectProfile(user.id);
      const sessionId = await createSession(user.id, profileId);
      setSessionCookie(reply, sessionId, request.protocol === "https");
      // The same message either way; only the owner, who reads the Activity
      // log, sees which password it was.
      await logActivity("account", "Signed in", {
        username: user.username,
        ip,
        method: "password",
        ...(decoy ? { decoy: true } : {}),
      });
      return { user: { id: user.id, username: user.username } };
    })
  );

  app.patch<{ Body: { username?: string; accountPassword?: unknown; profilePin?: unknown } }>(
    "/api/auth/account",
    async (request, reply) => {
      if (!request.user) {
        reply.code(401);
        return { error: "Authentication required" };
      }
      // Changing the sign-in name needs proof it's you (see proveIdentity).
      const failure = await proveIdentity(request, request.body ?? {});
      if (failure) {
        reply.code(403);
        return failure;
      }

      const username = typeof request.body.username === "string" ? request.body.username.trim() : "";
      if (!username) {
        reply.code(400);
        return { error: "Username is required" };
      }

      // Checked up front so a clash reads as 409 rather than surfacing the
      // raw unique-constraint violation as a 500.
      const [clash] = await db
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.username, username), ne(users.id, request.user.id)));
      if (clash) {
        reply.code(409);
        return { error: "That username is taken" };
      }

      const [updated] = await db
        .update(users)
        .set({ username })
        .where(eq(users.id, request.user.id))
        .returning();
      if (updated.username !== request.user.username) {
        await logActivity("account", `Username changed to "${updated.username}"`, {
          fields: ["username"],
          username: updated.username,
        });
      }
      return { user: { id: updated.id, username: updated.username } };
    }
  );

  app.post<{ Body: { currentPassword?: string; newPassword?: string } }>(
    "/api/auth/password",
    async (request, reply) => {
      if (!request.user) {
        reply.code(401);
        return { error: "Authentication required" };
      }

      const { currentPassword, newPassword } = request.body;
      if (typeof newPassword !== "string" || newPassword.length < MIN_PASSWORD_LENGTH) {
        reply.code(400);
        return { error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters` };
      }

      const [user] = await db.select().from(users).where(eq(users.id, request.user.id));
      // Requiring the current password is what stops someone who walks up to
      // an unlocked browser from locking you out of your own server.
      // Through the shared, throttled check rather than a bare hash compare,
      // so this route can't be used to guess the password without limit.
      if (!user || !(await accountPasswordOk(user.id, currentPassword))) {
        reply.code(403);
        return { error: "Current password is incorrect" };
      }
      if (await isDecoyPassword(user, newPassword)) {
        reply.code(400);
        return { error: SAME_AS_DECOY, code: "same_as_decoy" };
      }

      await db
        .update(users)
        .set({ passwordHash: await hashPassword(newPassword) })
        .where(eq(users.id, user.id));

      // Every other session is dropped — a password change should end any
      // login you didn't make. The current one survives so you aren't kicked
      // out of the page you just used to change it.
      const current = request.cookies[SESSION_COOKIE];
      await db
        .delete(sessions)
        .where(current ? and(eq(sessions.userId, user.id), ne(sessions.id, current)) : eq(sessions.userId, user.id));

      await logActivity("account", "Password changed");
      return { ok: true };
    }
  );

  // -------------------------------------------------------------------------
  // Forgot password: no email to send, so the proof is either the
  // authenticator app set up in Settings, or a code only someone at the
  // server machine can read (see auth/resetCode.ts).
  // -------------------------------------------------------------------------

  app.post("/api/auth/recover/code", async (request, reply) => {
    if (!(await hasAnyUser())) {
      reply.code(409);
      return { error: "There is no account yet" };
    }
    const issued = await issueResetCode((line) => {
      // A plain line rather than only the structured log, so it stands out
      // in `docker compose logs` and can be read without parsing JSON.
      console.warn(`\n[arc-light] ${line}\n`);
      app.log.warn(line);
    });
    if (!issued) {
      reply.code(429);
      return { error: "A code was sent a moment ago. Wait half a minute before asking again." };
    }
    await logActivity("account", `Password recovery code requested from ${request.ip}`, { ip: request.ip });
    return { ok: true };
  });

  app.post<{ Body: { method?: unknown; code?: unknown; newPassword?: unknown } }>(
    "/api/auth/recover",
    // The same lock and the same attempt budget as signing in: six digits is
    // a million guesses, and this must not be a second, unthrottled door.
    async (request, reply) => serialized("login", async () => {
      const ip = request.ip;
      const wait = retryAfterSeconds(ip);
      if (wait > 0) {
        reply.code(429).header("Retry-After", String(wait));
        return { error: "Too many attempts. Try again in a few minutes.", retryAfterSeconds: wait };
      }

      const { method, code, newPassword } = request.body ?? {};
      // Checked before the code, so a short password doesn't use one up.
      if (typeof newPassword !== "string" || newPassword.length < MIN_PASSWORD_LENGTH) {
        reply.code(400);
        return { error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters` };
      }

      const [user] = await db.select().from(users).limit(1);
      if (!user) {
        reply.code(409);
        return { error: "There is no account yet" };
      }

      let ok = false;
      if (method === "authenticator" && user.totpSecret) {
        const step = verifyTotp(user.totpSecret, code, Date.now(), user.totpLastStep);
        if (step !== null) {
          ok = true;
          await db.update(users).set({ totpLastStep: step }).where(eq(users.id, user.id));
        }
      } else if (method === "server") {
        ok = await consumeResetCode(code);
      }
      // The method is a fixed word, never the code that came with it.
      const via = method === "authenticator" ? "authenticator" : method === "server" ? "server" : "unknown";
      if (!ok) {
        recordFailure(ip);
        await logActivity("account", `Failed password recovery attempt from ${ip}`, { ip, method: via });
        reply.code(401);
        return { error: "That code isn't right, or it has expired" };
      }

      attempts.delete(ip);
      // Checked after the code, so it says nothing about the decoy to someone
      // who can't prove they own the account.
      if (await isDecoyPassword(user, newPassword)) {
        reply.code(400);
        return { error: SAME_AS_DECOY, code: "same_as_decoy" };
      }
      await db
        .update(users)
        .set({ passwordHash: await hashPassword(newPassword) })
        .where(eq(users.id, user.id));
      // Any outstanding server code is spent too: the password it was for is gone.
      await clearResetCode();
      // Every session goes — whoever forgot the password may not be the only
      // one who had it — and you are signed in fresh with the new one.
      await db.delete(sessions).where(eq(sessions.userId, user.id));
      const sessionId = await createSession(user.id, await autoSelectProfile(user.id));
      setSessionCookie(reply, sessionId, request.protocol === "https");
      await logActivity(
        "account",
        via === "authenticator"
          ? "Password reset with the authenticator app"
          : "Password reset with a server recovery code",
        { ip, method: via },
      );
      return { user: { id: user.id, username: user.username } };
    }),
  );

  // Private viewing for this session: nothing watched is recorded while on.
  app.put<{ Body: { on?: unknown } | undefined }>("/api/auth/private-viewing", async (request, reply) => {
    const on = request.body?.on;
    if (typeof on !== "boolean") {
      reply.code(400);
      return { error: "on must be true or false" };
    }
    await setPrivateViewing(request.user!.sessionId, on);
    return { privateViewing: on };
  });

  // -------------------------------------------------------------------------
  // Decoy password (owner only, see ownerRoutes.ts and auth/decoy.ts).
  // -------------------------------------------------------------------------

  app.get("/api/auth/decoy", async (request) => {
    const [user] = await db
      .select({ decoyPasswordHash: users.decoyPasswordHash })
      .from(users)
      .where(eq(users.id, request.user!.id));
    return { enabled: Boolean(user?.decoyPasswordHash) };
  });

  app.put<{ Body: { password?: unknown; accountPassword?: unknown } | undefined }>(
    "/api/auth/decoy",
    async (request, reply) => serialized("decoy", async () => {
      const userId = request.user!.id;
      const { password, accountPassword } = request.body ?? {};
      if (typeof password !== "string" || password.length < MIN_PASSWORD_LENGTH) {
        reply.code(400);
        return { error: `The decoy password must be at least ${MIN_PASSWORD_LENGTH} characters` };
      }
      if (!(await accountPasswordOk(userId, accountPassword))) {
        reply.code(403);
        return { error: "That account password isn't right", code: "account_password_required" };
      }
      if (password === accountPassword) {
        reply.code(400);
        return { error: "The decoy password must be different from your real password", code: "same_as_password" };
      }
      const [user] = await db.select({ decoyPasswordHash: users.decoyPasswordHash }).from(users).where(eq(users.id, userId));
      await setDecoyPassword(userId, password);
      await logActivity("account", user?.decoyPasswordHash ? "Decoy password changed" : "Decoy password set");
      return { enabled: true };
    }),
  );

  app.delete<{ Body: { accountPassword?: unknown } | undefined }>(
    "/api/auth/decoy",
    async (request, reply) => serialized("decoy", async () => {
      const userId = request.user!.id;
      if (!(await accountPasswordOk(userId, request.body?.accountPassword))) {
        reply.code(403);
        return { error: "That account password isn't right", code: "account_password_required" };
      }
      await removeDecoyPassword(userId);
      await logActivity("account", "Decoy password removed");
      return { enabled: false };
    }),
  );

  // -------------------------------------------------------------------------
  // Authenticator app setup (owner only, see ownerRoutes.ts).
  // -------------------------------------------------------------------------

  app.get("/api/auth/totp", async (request, reply) => {
    if (!request.user) {
      reply.code(401);
      return { error: "Authentication required" };
    }
    const [user] = await db.select().from(users).where(eq(users.id, request.user.id));
    return { enabled: Boolean(user?.totpSecret) };
  });

  app.post<{ Body: { accountPassword?: unknown } }>("/api/auth/totp/setup", async (request, reply) => {
    if (!request.user) {
      reply.code(401);
      return { error: "Authentication required" };
    }
    // Your password, every time: an authenticator can reset the password, so
    // letting someone at an unlocked browser add theirs would hand them the
    // account later.
    if (!(await accountPasswordOk(request.user.id, request.body?.accountPassword))) {
      reply.code(403);
      return { error: "Your password is incorrect" };
    }
    const secret = generateTotpSecret();
    await db.update(users).set({ totpPendingSecret: secret }).where(eq(users.id, request.user.id));
    return { secret, uri: totpUri(secret, request.user.username) };
  });

  app.post<{ Body: { code?: unknown } }>("/api/auth/totp/enable", async (request, reply) => {
    if (!request.user) {
      reply.code(401);
      return { error: "Authentication required" };
    }
    const [user] = await db.select().from(users).where(eq(users.id, request.user.id));
    if (!user?.totpPendingSecret) {
      reply.code(409);
      return { error: "Start the setup again" };
    }
    const step = verifyTotp(user.totpPendingSecret, request.body?.code, Date.now(), null);
    if (step === null) {
      reply.code(400);
      return { error: "That code doesn't match. Check the time on your phone is set automatically." };
    }
    await db
      .update(users)
      .set({ totpSecret: user.totpPendingSecret, totpPendingSecret: null, totpLastStep: step })
      .where(eq(users.id, user.id));
    await logActivity("account", "Two-factor authentication turned on");
    return { enabled: true };
  });

  app.post<{ Body: { accountPassword?: unknown } }>("/api/auth/totp/disable", async (request, reply) => {
    if (!request.user) {
      reply.code(401);
      return { error: "Authentication required" };
    }
    if (!(await accountPasswordOk(request.user.id, request.body?.accountPassword))) {
      reply.code(403);
      return { error: "Your password is incorrect" };
    }
    await db
      .update(users)
      .set({ totpSecret: null, totpPendingSecret: null, totpLastStep: null })
      .where(eq(users.id, request.user.id));
    await logActivity("account", "Two-factor authentication turned off");
    return { enabled: false };
  });

  app.post("/api/auth/logout", async (request, reply) => {
    await destroySession(request.cookies[SESSION_COOKIE]);
    reply.clearCookie(SESSION_COOKIE, { path: "/" });
    // Only a real session ending: a stray logout from a signed-out page is not one.
    if (request.user) await logActivity("account", "Signed out", { username: request.user.username });
    return { ok: true };
  });
}
