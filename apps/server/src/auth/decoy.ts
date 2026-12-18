// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { and, eq } from "drizzle-orm";
import { db } from "../db/client.js";
import { profiles, sessions, users } from "../db/schema.js";
import { hashPassword, verifyPassword } from "./passwords.js";

/**
 * The decoy password: a second password for the same account that signs in
 * to an empty-looking library, for when someone makes you open the app.
 *
 * It lands on a profile of its own (profiles.is_decoy) that wears the owner's
 * name and colour, so the header looks the same. Everything else follows from
 * that profile:
 *
 * - library/visibility.ts `notDecoy` (and through it `visibleItems`,
 *   `visibleItemsSql`, `decoyGate` and `itemReachable`) hides every item from
 *   it, so every list, count and by-id lookup comes back empty;
 * - auth/guard.ts lets it reach only DECOY_ROUTES (auth/ownerRoutes.ts) and
 *   answers everything else 404;
 * - it never appears in the picker, and no real session can select it.
 *
 * The real password, passkeys and recovery always reach the real account.
 */

export type DecoyAccount = { id: number; decoyPasswordHash: string | null };

/** The account's decoy profile id, or null when no decoy is set. */
export async function decoyProfileId(userId: number): Promise<number | null> {
  const [row] = await db
    .select({ id: profiles.id })
    .from(profiles)
    .where(and(eq(profiles.userId, userId), eq(profiles.isDecoy, true)));
  return row?.id ?? null;
}

/**
 * Points the decoy profile at the owner's current name and colour, creating
 * it when there is none, and returns its id. Done on every decoy sign-in, so
 * renaming the owner profile never gives the decoy away.
 */
export async function syncDecoyProfile(userId: number): Promise<number> {
  const [owner] = await db
    .select({ name: profiles.name, color: profiles.color, firstName: profiles.firstName, lastName: profiles.lastName })
    .from(profiles)
    .where(and(eq(profiles.userId, userId), eq(profiles.isOwner, true)));
  const look = {
    name: owner?.name ?? "Owner",
    color: owner?.color ?? "#6366f1",
    firstName: owner?.firstName ?? null,
    lastName: owner?.lastName ?? null,
  };
  const existing = await decoyProfileId(userId);
  if (existing !== null) {
    await db.update(profiles).set(look).where(eq(profiles.id, existing));
    return existing;
  }
  const [created] = await db
    .insert(profiles)
    .values({ userId, ...look, isDecoy: true })
    .returning({ id: profiles.id });
  return created.id;
}

/** Sets or replaces the decoy password. */
export async function setDecoyPassword(userId: number, password: string): Promise<void> {
  const decoyPasswordHash = await hashPassword(password);
  await syncDecoyProfile(userId);
  await db.update(users).set({ decoyPasswordHash }).where(eq(users.id, userId));
}

/**
 * Turns the decoy off: the password, its profile and every session signed in
 * with it. The sessions go first and explicitly — deleting the profile alone
 * would set their profile to null and drop them at the real picker.
 */
export async function removeDecoyPassword(userId: number): Promise<void> {
  const id = await decoyProfileId(userId);
  await db.transaction(async (tx) => {
    await tx.update(users).set({ decoyPasswordHash: null }).where(eq(users.id, userId));
    if (id !== null) {
      await tx.delete(sessions).where(eq(sessions.profileId, id));
      await tx.delete(profiles).where(eq(profiles.id, id));
    }
  });
}

/** Whether `password` is this account's decoy password. False when none is set. */
export async function isDecoyPassword(account: DecoyAccount, password: string): Promise<boolean> {
  return account.decoyPasswordHash !== null && verifyPassword(password, account.decoyPasswordHash);
}
