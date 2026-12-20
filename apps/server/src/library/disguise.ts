// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { eq } from "drizzle-orm";
import { db } from "../db/client.js";
import { appSettings } from "../db/schema.js";

/**
 * The app's disguise, and what its cover app holds.
 *
 * The disguise is what the browser tab calls the app ("Focus") and what the
 * decoy password opens: a working focus timer instead of an empty library.
 * It is always on, on every device and browser, including one that has never
 * signed in: it travels on GET /api/auth/status, which answers before sign-in.
 *
 * The cover's contents (the notes typed into it, the weather city) are kept
 * here too, so the cover looks the same wherever it is opened, and lived-in.
 */

export type Disguise = { kind: "focus" };

const COVER_KEY = "coverData";

/**
 * Always Focus. The disguise used to be a setting (on or off, and before
 * that one per kind of cover app); it is on for everyone now, whatever an
 * older build saved, so there is nothing to read.
 */
export async function getDisguise(): Promise<Disguise> {
  return { kind: "focus" };
}

export type CoverNote = { id: string; title: string; body: string; updated: number };
export type CoverData = { notes: CoverNote[] | null; city: string | null };

const MAX_NOTES = 200;

/** Validates the cover's contents. `null` notes means "never written", so the starter notes show. */
export function cleanCover(raw: unknown): CoverData {
  const value = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const notes = Array.isArray(value.notes)
    ? value.notes
        .filter((note): note is Record<string, unknown> => !!note && typeof note === "object")
        .slice(0, MAX_NOTES)
        .map((note) => ({
          id: typeof note.id === "string" ? note.id.slice(0, 64) : crypto.randomUUID(),
          title: typeof note.title === "string" ? note.title.slice(0, 200) : "",
          body: typeof note.body === "string" ? note.body.slice(0, 20_000) : "",
          updated: typeof note.updated === "number" && Number.isFinite(note.updated) ? note.updated : Date.now(),
        }))
    : null;
  const city = typeof value.city === "string" && value.city.trim() ? value.city.trim().slice(0, 80) : null;
  return { notes, city };
}

export async function getCover(): Promise<CoverData> {
  const [row] = await db.select().from(appSettings).where(eq(appSettings.key, COVER_KEY));
  return cleanCover(row?.value);
}

/** Merges what changed into what is kept: the notes app and the weather app save separately. */
export async function saveCover(patch: Partial<CoverData>): Promise<CoverData> {
  const next = cleanCover({ ...(await getCover()), ...patch });
  await db
    .insert(appSettings)
    .values({ key: COVER_KEY, value: next })
    .onConflictDoUpdate({ target: appSettings.key, set: { value: next, updatedAt: new Date() } });
  return next;
}
