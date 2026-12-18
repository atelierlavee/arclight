// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { and, asc, eq, ne, not, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { db } from "../db/client.js";
import { logActivity } from "../activity/log.js";
import { profiles } from "../db/schema.js";
import { hashPassword, verifyPassword } from "../auth/passwords.js";
import { serialized } from "../auth/serialize.js";
import { lockPrivacySession } from "../auth/privacyUnlock.js";
import { accountPasswordOk, proveIdentity } from "../auth/profileProof.js";
import { setSessionProfile } from "../auth/sessions.js";
import { sweeper } from "../auth/sweep.js";
import { parseId } from "./mediaItemQueries.js";
import { setPrivacyPassword } from "./privacy.js";

/**
 * Netflix-style profiles: who is watching, under one sign-in.
 *
 * The account (users) is what gets you through the door; a profile is whose
 * history, favourites and settings you then see. Everything here is
 * scoped to the signed-in account, so a profile id from another account is
 * simply "not found".
 *
 * Who may do what is split between the guard and these handlers: creating
 * and deleting profiles is in auth/ownerRoutes.ts; renaming, recolouring and
 * PINs depend on *which* profile is being changed, so they are decided here.
 */

const PIN_PATTERN = /^\d{4,8}$/;
const COLOR_PATTERN = /^#[0-9a-f]{6}$/i;
const MAX_NAME_LENGTH = 40;
const MAX_PROFILES = 20;
const DEFAULT_COLOR = "#6366f1";

/**
 * Wrong-PIN attempts at the picker, per session.
 *
 * Per session rather than per profile so cycling through profiles buys no
 * extra guesses. An escalating lockout (1 min, doubling, capped at a day)
 * after five free tries: a 4-digit PIN is only 10,000
 * guesses, so the free ones have to stay few. In memory for the reasons the
 * other throttles are — single instance, and a restart costs an attacker
 * the account password or a passkey to get a session again anyway.
 */
const MAX_ATTEMPTS = 5;
const FORGET_AFTER_MS = 24 * 60 * 60 * 1000;
type AttemptRecord = { count: number; blockedUntil: number; lastAt: number };
const attempts = new Map<string, AttemptRecord>();
// Across every session. Logging in again gives a fresh session and so a fresh
// per-session budget; this is what stops that from being a way round the
// limit.
const MAX_GLOBAL_ATTEMPTS = 25;
const globalPinAttempts: AttemptRecord = { count: 0, blockedUntil: 0, lastAt: 0 };
const sweepAttempts = sweeper(
  attempts,
  (record, now) => record.blockedUntil <= now && now - record.lastAt > FORGET_AFTER_MS,
);

const BASE_LOCKOUT_MS = 60_000;
const MAX_LOCKOUT_MS = 24 * 60 * 60 * 1000;

/**
 * How long the lockout runs after the `count`th consecutive failure. The
 * count keeps rising past the allowance rather than resetting when a lockout
 * ends, so each further wrong guess doubles the next wait instead of buying a
 * fresh batch of free tries.
 */
export function lockoutMs(count: number, allowance: number): number {
  if (count < allowance) return 0;
  // Bounded exponent: 2^30 minutes is already far past the cap.
  const doublings = Math.min(count - allowance, 30);
  return Math.min(BASE_LOCKOUT_MS * 2 ** doublings, MAX_LOCKOUT_MS);
}

/** Test hook: the counters are process-wide, so suites reset them between cases. */
export function resetProfilePinAttempts(): void {
  attempts.clear();
  Object.assign(globalPinAttempts, { count: 0, blockedUntil: 0, lastAt: 0 });
}

type ProfileRow = typeof profiles.$inferSelect;

/** The public shape — never the PIN hash, only whether there is one. */
function present(row: ProfileRow) {
  return {
    id: row.id,
    name: row.name,
    firstName: row.firstName,
    lastName: row.lastName,
    color: row.color,
    isOwner: row.isOwner,
    hasPin: row.pinHash !== null,
    position: row.position,
  };
}

/** One of the signed-in account's profiles, or null (answered as 404). */
async function ownProfile(request: FastifyRequest, rawId: unknown): Promise<ProfileRow | null> {
  const id = parseId(rawId);
  const userId = request.user?.id;
  if (id === null || userId === undefined) return null;
  const [row] = await db
    .select()
    .from(profiles)
    // The decoy profile is never something to pick, rename or delete: it
    // only exists for the decoy password (auth/decoy.ts).
    .where(and(eq(profiles.id, id), eq(profiles.userId, userId), not(profiles.isDecoy)));
  return row ?? null;
}

/**
 * Checks a PIN against the throttle. Returns true when it is right; when it
 * is not (or the session is locked out) the reply is already sent.
 */
async function checkPin(
  request: FastifyRequest,
  reply: FastifyReply,
  pinHash: string,
  pin: unknown,
): Promise<boolean> {
  // One attempt at a time: the throttle is read, a slow hash is verified,
  // then the failure is recorded, and parallel requests would all read the
  // counter before the first failure landed.
  return serialized("profile-pin", async () => {
    sweepAttempts();
    const sessionId = request.user!.sessionId;
    const now = Date.now();
    const record = attempts.get(sessionId) ?? { count: 0, blockedUntil: 0, lastAt: now };
    const blockedUntil = Math.max(record.blockedUntil, globalPinAttempts.blockedUntil);
    if (blockedUntil > now) {
      reply.code(429).send({
        error: "Too many attempts",
        code: "pin_locked",
        retryAfterSeconds: Math.ceil((blockedUntil - now) / 1000),
      });
      return false;
    }
    if (typeof pin === "string" && (await verifyPassword(pin, pinHash))) {
      attempts.delete(sessionId);
      return true;
    }
    for (const [target, allowance] of [
      [record, MAX_ATTEMPTS],
      [globalPinAttempts, MAX_GLOBAL_ATTEMPTS],
    ] as const) {
      target.count += 1;
      target.lastAt = now;
      const wait = lockoutMs(target.count, allowance);
      if (wait > 0) target.blockedUntil = now + wait;
    }
    attempts.set(sessionId, record);
    reply.code(403).send({
      error: "Wrong PIN",
      code: "bad_pin",
      attemptsLeft: Math.max(0, MAX_ATTEMPTS - record.count),
    });
    return false;
  });
}

/** Validates a name; returns the trimmed name or an error message. */
function cleanName(raw: unknown): { name: string } | { error: string } {
  if (typeof raw !== "string" || !raw.trim()) return { error: "name is required" };
  const name = raw.trim();
  if (name.length > MAX_NAME_LENGTH) return { error: `name must be at most ${MAX_NAME_LENGTH} characters` };
  return { name };
}

/** How long a first or last name may be. */
const MAX_PERSON_NAME_LENGTH = 40;

/**
 * Validates a first or last name: trimmed, at most 40 characters, and an
 * empty one clears it (null). Returns an error message instead when invalid.
 */
function cleanPersonName(raw: unknown, label: string): { value: string | null } | { error: string } {
  if (raw === null) return { value: null };
  if (typeof raw !== "string") return { error: `${label} must be text` };
  const value = raw.trim();
  if (value.length > MAX_PERSON_NAME_LENGTH) {
    return { error: `${label} must be at most ${MAX_PERSON_NAME_LENGTH} characters` };
  }
  return { value: value || null };
}

async function nameTaken(userId: number, name: string, exceptId?: number): Promise<boolean> {
  const [clash] = await db
    .select({ id: profiles.id })
    .from(profiles)
    .where(
      and(
        eq(profiles.userId, userId),
        not(profiles.isDecoy),
        sql`lower(${profiles.name}) = lower(${name})`,
        exceptId === undefined ? undefined : ne(profiles.id, exceptId),
      ),
    );
  return clash !== undefined;
}

/**
 * A switch drops every privacy unlock the session held, whichever profile
 * they were for: proving yourself as one person must not carry over
 * to the next one at the keyboard.
 */
function clearUnlocks(sessionId: string): void {
  lockPrivacySession(sessionId);
}

export async function profileRoutes(app: FastifyInstance): Promise<void> {
  // Reachable without a profile picked: this is what the picker draws.
  app.get("/api/profiles", async (request) => {
    // A decoy sign-in sees only itself: one profile, like a fresh install.
    // Everyone else never sees it.
    const decoy = request.profile?.isDecoy === true;
    const rows = await db
      .select()
      .from(profiles)
      .where(
        and(
          eq(profiles.userId, request.user!.id),
          decoy ? eq(profiles.id, request.profile!.id) : not(profiles.isDecoy),
        ),
      )
      .orderBy(asc(profiles.position), asc(profiles.id));
    return { profiles: rows.map(present) };
  });

  app.post<{ Params: { id: string }; Body: { pin?: unknown } | undefined }>(
    "/api/profiles/:id/select",
    async (request, reply) => serialized(`profile-select:${request.user!.sessionId}`, async () => {
      const row = await ownProfile(request, request.params.id);
      if (!row) {
        reply.code(404);
        return { error: "Not found" };
      }
      if (row.pinHash !== null && !(await checkPin(request, reply, row.pinHash, request.body?.pin))) {
        // A wrong PIN, not a lockout (429): only actual guesses are events.
        if (reply.statusCode === 403) {
          await logActivity("profile", `Wrong PIN entered for profile "${row.name}"`, { profileId: row.id });
        }
        return reply;
      }
      const sessionId = request.user!.sessionId;
      clearUnlocks(sessionId);
      await setSessionProfile(sessionId, row.id);
      await logActivity("profile", `Switched to profile "${row.name}"`, { profileId: row.id });
      return { profile: present(row) };
    }),
  );

  app.post("/api/profiles/deselect", async (request) => {
    const sessionId = request.user!.sessionId;
    const leaving = request.profile;
    clearUnlocks(sessionId);
    await setSessionProfile(sessionId, null);
    // A real switch-out back to the picker; nothing to say when none was picked.
    if (leaving) await logActivity("profile", `Left profile "${leaving.name}"`, { profileId: leaving.id });
    return { ok: true };
  });

  // Owner only (auth/ownerRoutes.ts).
  app.post<{ Body: { name?: unknown; color?: unknown } | undefined }>(
    "/api/profiles",
    async (request, reply) => serialized("profiles-create", async () => {
      const userId = request.user!.id;
      const named = cleanName(request.body?.name);
      if ("error" in named) {
        reply.code(400);
        return { error: named.error };
      }
      const color = request.body?.color ?? DEFAULT_COLOR;
      if (typeof color !== "string" || !COLOR_PATTERN.test(color)) {
        reply.code(400);
        return { error: "color must be a #rrggbb hex colour" };
      }
      if (await nameTaken(userId, named.name)) {
        reply.code(409);
        return { error: "A profile with that name already exists" };
      }
      const [{ total, maxPosition }] = await db
        .select({
          total: sql<number>`count(*)::int`,
          maxPosition: sql<number>`coalesce(max(${profiles.position}), 0)::int`,
        })
        .from(profiles)
        .where(and(eq(profiles.userId, userId), not(profiles.isDecoy)));
      if (total >= MAX_PROFILES) {
        reply.code(400);
        return { error: `At most ${MAX_PROFILES} profiles` };
      }
      const [created] = await db
        .insert(profiles)
        .values({ userId, name: named.name, color, position: maxPosition + 1 })
        .returning();
      await logActivity("profile", `Profile "${created.name}" created`, { profileId: created.id });
      reply.code(201);
      return { profile: present(created) };
    }),
  );

  /**
   * Rename / recolour / reorder. Your own profile, or — for the owner —
   * anyone's. Not in OWNER_ONLY_ROUTES because "self" is decided per row.
   */
  app.patch<{
    Params: { id: string };
    Body:
      | {
          name?: unknown;
          firstName?: unknown;
          lastName?: unknown;
          color?: unknown;
          position?: unknown;
          accountPassword?: unknown;
          profilePin?: unknown;
        }
      | undefined;
  }>(
    "/api/profiles/:id",
    async (request, reply) => {
      const row = await ownProfile(request, request.params.id);
      if (!row) {
        reply.code(404);
        return { error: "Not found" };
      }
      const self = row.id === request.profile?.id;
      if (!self && !request.profile?.isOwner) {
        reply.code(403);
        return { error: "Only the owner profile can change other profiles", code: "owner_only" };
      }
      const body = request.body ?? {};
      // Any change to a profile needs proof it's you (see proveIdentity).
      // Reordering the picker alone is housekeeping, not a change to anyone.
      const changesProfile = ["name", "firstName", "lastName", "color"].some(
        (field) => body[field as keyof typeof body] !== undefined,
      );
      if (changesProfile) {
        const failure = await proveIdentity(request, body);
        if (failure) {
          reply.code(403);
          return failure;
        }
      }
      const patch: Partial<typeof profiles.$inferInsert> = {};
      if (body.name !== undefined) {
        const named = cleanName(body.name);
        if ("error" in named) {
          reply.code(400);
          return { error: named.error };
        }
        if (await nameTaken(row.userId, named.name, row.id)) {
          reply.code(409);
          return { error: "A profile with that name already exists" };
        }
        patch.name = named.name;
      }
      for (const [field, label] of [
        ["firstName", "First name"],
        ["lastName", "Last name"],
      ] as const) {
        if (body[field] === undefined) continue;
        const cleaned = cleanPersonName(body[field], label);
        if ("error" in cleaned) {
          reply.code(400);
          return { error: cleaned.error };
        }
        patch[field] = cleaned.value;
      }
      if (body.color !== undefined) {
        if (typeof body.color !== "string" || !COLOR_PATTERN.test(body.color)) {
          reply.code(400);
          return { error: "color must be a #rrggbb hex colour" };
        }
        patch.color = body.color;
      }
      if (body.position !== undefined) {
        // The order of the picker is the household's, so the owner's call.
        if (!request.profile?.isOwner) {
          reply.code(403);
          return { error: "Only the owner profile can reorder profiles", code: "owner_only" };
        }
        if (typeof body.position !== "number" || !Number.isInteger(body.position) || body.position < 0 || body.position > 1000) {
          reply.code(400);
          return { error: "position must be a whole number from 0 to 1000" };
        }
        patch.position = body.position;
      }
      if (Object.keys(patch).length === 0) {
        reply.code(400);
        return { error: "Nothing to update" };
      }
      const [updated] = await db.update(profiles).set(patch).where(eq(profiles.id, row.id)).returning();
      // Only what actually changed, named rather than valued — except a
      // rename, which says what to.
      const labels: Record<string, string> = {
        firstName: "first name",
        lastName: "last name",
        color: "colour",
      };
      const changed = (Object.keys(patch) as (keyof typeof patch)[]).filter((key) => patch[key] !== row[key]);
      if (changed.length > 0) {
        const parts = changed.map((key) => (key === "name" ? `renamed to "${updated.name}"` : labels[key] ?? key));
        await logActivity("profile", `Profile "${row.name}" changed: ${parts.join(", ")}`, {
          profileId: row.id,
          fields: changed,
        });
      }
      return { profile: present(updated) };
    },
  );

  /**
   * Deletes a profile and, by cascade, everything that was theirs: history,
   * favourites, ratings, fire marks, settings, passkeys. Owner only
   * (ownerRoutes.ts); the owner profile itself cannot go — the library would
   * be left with nobody to manage it.
   */
  app.delete<{ Params: { id: string } }>("/api/profiles/:id", async (request, reply) => {
    const row = await ownProfile(request, request.params.id);
    if (!row) {
      reply.code(404);
      return { error: "Not found" };
    }
    if (row.isOwner) {
      reply.code(400);
      return { error: "The owner profile cannot be deleted" };
    }
    await db.delete(profiles).where(eq(profiles.id, row.id));
    await logActivity("profile", `Profile "${row.name}" deleted`, { profileId: row.id });
    return { ok: true };
  });

  /**
   * Sets, changes or (newPin: null) clears a profile PIN.
   *
   * Your own: give the current PIN when there is one — the account password
   * is not asked for, so a housemate never needs the owner's. Someone
   * else's: owner only, proving the account password, and no current PIN —
   * that is the "forgot my PIN" reset.
   */
  app.put<{
    Params: { id: string };
    Body: { newPin?: unknown; currentPin?: unknown; accountPassword?: unknown } | undefined;
  }>("/api/profiles/:id/pin", async (request, reply) => {
    const row = await ownProfile(request, request.params.id);
    if (!row) {
      reply.code(404);
      return { error: "Not found" };
    }
    const body = request.body ?? {};
    const newPin = body.newPin;
    if (newPin !== null && (typeof newPin !== "string" || !PIN_PATTERN.test(newPin))) {
      reply.code(400);
      return { error: "newPin must be 4 to 8 digits, or null to remove it" };
    }

    const self = row.id === request.profile?.id;
    if (self) {
      if (row.pinHash !== null && !(await checkPin(request, reply, row.pinHash, body.currentPin))) {
        if (reply.statusCode === 403) {
          await logActivity("profile", `Wrong PIN entered for profile "${row.name}"`, { profileId: row.id });
        }
        return reply;
      }
    } else {
      if (!request.profile?.isOwner) {
        reply.code(403);
        return { error: "Only the owner profile can reset another profile's PIN", code: "owner_only" };
      }
      if (!(await accountPasswordOk(request.user!.id, body.accountPassword))) {
        reply.code(403);
        return { error: "That account password isn't right", code: "account_password_required" };
      }
    }

    const pinHash = newPin === null ? null : await hashPassword(newPin);
    await db.update(profiles).set({ pinHash }).where(eq(profiles.id, row.id));
    const verb = pinHash === null ? "removed" : row.pinHash === null ? "set" : self ? "changed" : "reset";
    await logActivity("profile", `PIN ${verb} for profile "${row.name}"`, { profileId: row.id });
    return { hasPin: pinHash !== null };
  });

  /**
   * The owner's way out for a housemate who forgot their privacy password:
   * clears it for that profile, proving the account password. Clearing rather than setting, so the owner never
   * learns the new secret — the profile sets its own afterwards.
   */
  app.post<{
    Params: { id: string };
    Body: { accountPassword?: unknown; privacyPassword?: unknown } | undefined;
  }>("/api/profiles/:id/reset-secrets", async (request, reply) => {
    const row = await ownProfile(request, request.params.id);
    if (!row) {
      reply.code(404);
      return { error: "Not found" };
    }
    const body = request.body ?? {};
    if (body.privacyPassword !== true) {
      reply.code(400);
      return { error: "Say which to reset: privacyPassword" };
    }
    if (!(await accountPasswordOk(request.user!.id, body.accountPassword))) {
      reply.code(403);
      return { error: "That account password isn't right", code: "account_password_required" };
    }
    await setPrivacyPassword(row.id, null);
    const cleared = ["privacy password"];
    await logActivity("profile", `Reset ${cleared.join(" and ")} for profile "${row.name}"`, {
      profileId: row.id,
      cleared,
    });
    return { ok: true };
  });
}
