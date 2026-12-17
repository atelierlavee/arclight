// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

/**
 * The name a video's file gets when it is approved in the Inbox:
 *
 *     [Studio] Performer 1, Performer 2 - MM.DD.YYYY - Video title
 *
 * (See "File names" in the README.) The scanner reads nothing back from it;
 * it only makes the folder readable outside the app. A studio and a title are
 * required; the cast and the date are left out when unknown rather than
 * guessed. Mirrors apps/web/src/lib/suggestedFilename.ts, which the watch
 * page still uses to offer a name for copying.
 */

/** Characters no common filesystem allows in a name, and control characters. */
const ILLEGAL = /[\\/:*?"<>|\u0000-\u001f]/g;

/** Longest name, in bytes, that ext4, APFS and NTFS all take. */
const MAX_NAME_BYTES = 255;

function clean(value: string, { keepDashes = false } = {}): string {
  return value
    .replace(ILLEGAL, " ")
    // " - " is the format's separator. Inside a studio or performer it would
    // end the cast early; a title may keep it, as only the first one counts.
    .replace(keepDashes ? /$^/ : /\s+-\s+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    // Windows drops a trailing dot or space from a name; a leading dot hides it.
    .replace(/^\.+|\.+$/g, "")
    .trim();
}

/** "2026-11-02" -> "11.02.2026"; anything else is not a date worth naming. */
function conventionDate(iso: string | null | undefined): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? "");
  return match ? `${match[2]}.${match[3]}.${match[1]}` : null;
}

export type NameParts = {
  studio: string | null;
  performers: string[];
  /** ISO `YYYY-MM-DD`. */
  date: string | null;
  title: string;
};

/**
 * The name without its extension, or null when there is not enough to name
 * it by the convention (no studio, or no title).
 */
export function suggestedBaseName(parts: NameParts): string | null {
  const studio = clean((parts.studio ?? "").replace(/[[\]]/g, " "));
  const title = clean(parts.title, { keepDashes: true });
  if (!studio || !title) return null;

  const cast = parts.performers.map((name) => clean(name)).filter(Boolean).join(", ");
  const date = conventionDate(parts.date);

  // With no cast, `[Studio] - Title` is still valid: the first " - " simply
  // ends an empty cast.
  const rest = [date, title].filter(Boolean).join(" - ");
  const head = cast ? `[${studio}] ${cast}` : `[${studio}]`;
  return fitLength(`${head} - ${rest}`);
}

/** Trims a long name at a character boundary so name + extension fits. */
function fitLength(base: string, reserve = 10): string {
  let out = base;
  while (Buffer.byteLength(out) > MAX_NAME_BYTES - reserve) out = out.slice(0, -1);
  return out.trim();
}

/**
 * A name typed by hand, tidied for the disk, or an error saying why it can't
 * be used. Never a path: anything that could leave the folder is refused
 * rather than cleaned, so a mistake is seen instead of silently changed.
 */
export function checkBaseName(raw: string, extension: string): { name: string } | { error: string } {
  const name = raw.replace(/\s+/g, " ").trim().replace(/[. ]+$/, "");
  if (!name) return { error: "The file name is empty" };
  if (/[\\/]/.test(name)) return { error: "A file name can't contain / or \\" };
  if (new RegExp(ILLEGAL.source).test(name)) return { error: 'A file name can\'t contain : * ? " < > or |' };
  if (name.startsWith(".")) return { error: "A file name can't start with a dot" };
  if (Buffer.byteLength(name + extension) > MAX_NAME_BYTES) return { error: "The file name is too long" };
  return { name };
}
