// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "../db/client.js";
import { mediaItems, videoReadings } from "../db/schema.js";
import { examplesSignature, loadExampleVideos, positionOf, smooth, type ExampleVideo } from "./positionChapters.js";
import { dot, unit, type Frame, type ReadChapter } from "./sceneReading.js";

/**
 * Skip to the action: where a video's first sexual contact is, so the
 * talking, story and arrival before it can be skipped
 * (docs/skip-to-action-plan.md). "The action" is the first oral, handjob,
 * licking or position; kissing, undressing and teasing are still setup.
 *
 * The first source that finds a point decides it:
 * 1. Set by hand from the player's More menu (media_items.action_start_manual).
 * 2. ThePornDB's chapters: the first one that is contact.
 * 3. The picture, for videos without ThePornDB chapters: the first long
 *    stretch whose frames look like the library's contact chapters rather
 *    than its setup ones. Only used once a self-check shows it lands near
 *    the real start often enough.
 * 4. The read position chapters: the first named position. Later than first
 *    contact, but still past the talking.
 *
 * A guess is only kept between the first minute and 60% of the video: one
 * earlier has nothing worth skipping, and one later is more likely wrong
 * than a very long intro.
 */

export type ActionSource = "manual" | "tpdb" | "picture" | "position";
export type ActionPoint = { start: number; source: ActionSource };

/** A guess this early leaves nothing to skip. */
export const MIN_ACTION_SECONDS = 60;
/** A guess past this share of the video is more likely wrong than right. */
export const MAX_ACTION_SHARE = 0.6;
/** The picture needs contact to last this long before it counts as the start. */
const MIN_RUN_SECONDS = 30;
/** How much closer to "contact" than to "setup" a frame has to be. */
export const MARGIN = 0.02;
/** A self-check guess this close to ThePornDB's start counts as right. */
const HIT_SECONDS = 60;
/** Chaptered videos with a contact chapter needed before the self-check means anything. */
const MIN_CHECK_VIDEOS = 30;
/** Held-out guesses the picture has to make before its precision is trusted. */
const MIN_ANSWERED = 10;
/** The share of held-out guesses that must land within HIT_SECONDS. */
const MIN_PRECISION = 0.7;
/** Frames this close to a chapter's edge are left out: cuts are rarely exact. */
const EDGE_SECONDS = 5;
/** A chapter with no end runs at most this long when learning from it. */
const NO_END_SECONDS = 300;
/** Learned again at most this often, however often new chapters arrive. */
const RELEARN_MS = 24 * 60 * 60_000;
/** Bump to have every stored guess redone (a change in how it is made). */
const VERSION = "a1";

// ---- words ---------------------------------------------------------------

/**
 * Chapter words that mean contact. Positions are recognised by
 * positionChapters' own list, so a new position there counts here too.
 */
const CONTACT_WORDS = new Set([
  "blowjob", "bj", "oral", "deepthroat", "handjob", "hj", "licking", "eating", "cunnilingus",
  "rimming", "rimjob", "fingering", "titjob", "titfuck", "boobjob", "footjob", "69", "sixtynine",
]);
/** The same acts written as two words ("Blow Job", "Deep Throat"). */
const CONTACT_PAIRS = ["blow job", "hand job", "deep throat", "tit job", "titty fuck", "foot job", "rim job", "sixty nine", "eating out"];
/** Chapter words that mean the scene hasn't started yet. */
const SETUP_WORDS = new Set([
  "intro", "introduction", "talk", "talking", "interview", "story", "arrival", "arrives", "arriving",
  "kiss", "kissing", "undress", "undressing", "striptease", "strip", "stripping", "tease", "teasing",
  "pose", "posing", "conversation", "chat", "chatting",
]);

function wordsOf(title: string): string[] {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);
}

/** Whether a chapter title is contact, setup, or neither. Contact wins a title that is both ("Kissing and Blowjob"). */
export function chapterKind(title: string): "contact" | "setup" | null {
  const words = wordsOf(title);
  const joined = ` ${words.join(" ")} `;
  if (
    words.some((w) => CONTACT_WORDS.has(w)) ||
    CONTACT_PAIRS.some((pair) => joined.includes(` ${pair} `)) ||
    positionOf(title) !== null
  ) {
    return "contact";
  }
  // "Making out" is kissing by another name.
  if (words.some((w) => SETUP_WORDS.has(w)) || joined.includes(" making out ")) return "setup";
  return null;
}

/**
 * Where ThePornDB's chapters say the action starts: the first contact
 * chapter. A title in neither list counts only when everything before it is
 * setup, since a lone unknown first chapter ("Scene 1") says nothing.
 */
export function actionFromChapters(markers: { title: string; start: number }[]): number | null {
  const sorted = [...markers].sort((a, b) => a.start - b.start);
  let allSetup = true;
  let setupSeen = false;
  for (const m of sorted) {
    const kind = chapterKind(m.title);
    if (kind === "contact") return m.start;
    if (kind === "setup") {
      setupSeen = true;
      continue;
    }
    if (allSetup && setupSeen) return m.start;
    allSetup = false;
  }
  return null;
}

/** A point kept only between the first minute and 60% of the video; null otherwise. */
export function acceptAction(start: number | null, duration: number | null): number | null {
  if (start === null || !Number.isFinite(start)) return null;
  if (start < MIN_ACTION_SECONDS) return null;
  if (duration && duration > 0 && start > duration * MAX_ACTION_SHARE) return null;
  return Math.round(start);
}

// ---- the picture ---------------------------------------------------------

export type ActionCentres = { contact: number[]; setup: number[] };

/**
 * The start of the first stretch of at least 30 seconds where the frames sit
 * clearly closer to "contact" than to "setup". A kept frame stands until the
 * next one, since the visual index drops repeats; a lone frame that
 * disagrees with both neighbours is a cut-away, not a change.
 */
export function actionFromFrames(frames: Frame[], centres: ActionCentres, duration: number): number | null {
  if (frames.length === 0) return null;
  const contact = smooth(frames.map((f) => (dot(f.v, centres.contact) - dot(f.v, centres.setup) > MARGIN ? "contact" : null)));
  for (let i = 0; i < frames.length; i++) {
    if (contact[i] === null) continue;
    let j = i;
    while (j + 1 < frames.length && contact[j + 1] !== null) j++;
    const end = j + 1 < frames.length ? frames[j + 1].at : duration;
    if (end - frames[i].at >= MIN_RUN_SECONDS) return frames[i].at;
    i = j;
  }
  return null;
}

type FrameSums = { contact: number[] | null; setup: number[] | null };

/** One example video's frames summed by kind: inside a contact chapter or inside a setup one. */
export function sumFrames(video: Pick<ExampleVideo, "markers" | "frames" | "duration">): FrameSums {
  const markers = [...video.markers].sort((a, b) => a.start - b.start);
  const spans = markers.map((m, i) => {
    const next = markers.slice(i + 1).find((n) => n.start > m.start)?.start ?? video.duration;
    const end = m.end !== null && m.end > m.start ? m.end : Math.min(next, m.start + NO_END_SECONDS);
    return { kind: chapterKind(m.title), start: m.start, end: Math.min(end, video.duration) };
  });
  const sums: FrameSums = { contact: null, setup: null };
  for (const f of video.frames) {
    const inside = spans.filter((s) => f.at >= s.start + EDGE_SECONDS && f.at <= s.end - EDGE_SECONDS);
    const kinds = new Set(inside.map((s) => s.kind));
    // Only frames that are plainly one kind: none in an unknown chapter, none in both.
    if (kinds.size !== 1 || kinds.has(null)) continue;
    const kind = inside[0].kind!;
    const sum = (sums[kind] ??= new Array<number>(f.v.length).fill(0));
    for (let d = 0; d < f.v.length; d++) sum[d] += f.v[d];
  }
  return sums;
}

function add(a: number[] | null, b: number[] | null, sign = 1): number[] | null {
  if (!a) return b && sign === 1 ? [...b] : null;
  if (!b) return a;
  return a.map((x, d) => x + sign * b[d]);
}

const isZero = (v: number[]) => v.every((x) => Math.abs(x) < 1e-9);

function centresOf(sums: FrameSums): ActionCentres | null {
  if (!sums.contact || !sums.setup || isZero(sums.contact) || isZero(sums.setup)) return null;
  return { contact: unit(sums.contact), setup: unit(sums.setup) };
}

export type ActionCheck = {
  /** The centres from every example, or null when there is nothing to learn from. */
  centres: ActionCentres | null;
  /** Example videos ThePornDB gives a start for: what the check is scored on. */
  videos: number;
  /** Of those, how many the picture (with the video left out) gave a start for… */
  answered: number;
  /** …and how many of those landed within a minute of ThePornDB's. */
  hits: number;
  /** Whether the picture step is used. */
  enabled: boolean;
};

/**
 * Learns the two centres and checks them: each example video's start is
 * guessed from centres learned without it, and compared with what its own
 * chapters say. The picture step is used only when enough guesses were made
 * and most of them were right: a wrong jump is worse than none.
 */
export function checkActionCentres(videos: Pick<ExampleVideo, "markers" | "frames" | "duration">[]): ActionCheck {
  const perVideo = videos.map((v) => ({ video: v, sums: sumFrames(v), truth: actionFromChapters(v.markers) }));
  let total: FrameSums = { contact: null, setup: null };
  for (const { sums } of perVideo) total = { contact: add(total.contact, sums.contact), setup: add(total.setup, sums.setup) };
  const centres = centresOf(total);
  let scored = 0;
  let answered = 0;
  let hits = 0;
  for (const { video, sums, truth } of perVideo) {
    if (truth === null || video.frames.length === 0) continue;
    scored++;
    const without = centresOf({ contact: add(total.contact, sums.contact, -1), setup: add(total.setup, sums.setup, -1) });
    if (!without) continue;
    const guess = actionFromFrames(video.frames, without, video.duration);
    if (guess === null) continue;
    answered++;
    if (Math.abs(guess - truth) <= HIT_SECONDS) hits++;
  }
  const enabled =
    centres !== null && scored >= MIN_CHECK_VIDEOS && answered >= MIN_ANSWERED && hits / answered >= MIN_PRECISION;
  return { centres, videos: scored, answered, hits, enabled };
}

// ---- the library ---------------------------------------------------------

let learned: { signature: string; at: number; check: ActionCheck } | null = null;

/** What reading a video's action needs: the centres when the picture step is on, and a key that changes with them. */
export type ActionReader = { key: string; centres: ActionCentres | null; check: ActionCheck };

function keyOf(check: ActionCheck): string {
  if (!check.enabled || !check.centres) return `${VERSION}:off`;
  // From the centres themselves, so a restart that learns the same thing
  // doesn't have every video read again.
  const digest = createHash("sha1")
    .update(check.centres.contact.map((x) => x.toFixed(4)).join(","))
    .update("|")
    .update(check.centres.setup.map((x) => x.toFixed(4)).join(","))
    .digest("hex")
    .slice(0, 12);
  return `${VERSION}:${MARGIN}:${digest}`;
}

/**
 * Learns the centres when the examples have changed (at most once a day),
 * and says what to read with. Only reads stored data.
 */
export async function learnActionCentres(): Promise<ActionReader> {
  const signature = await examplesSignature();
  if (!learned || (learned.signature !== signature && Date.now() - learned.at > RELEARN_MS)) {
    const check = checkActionCentres(await loadExampleVideos());
    learned = { signature, at: Date.now(), check };
    if (check.videos > 0) {
      console.info(
        `Skip to the action: the picture landed within a minute on ${check.hits} of ${check.answered} guesses ` +
          `(${check.videos} chaptered videos); ${check.enabled ? "in use" : "not used yet"}`,
      );
    }
  }
  const { check } = learned;
  return { key: keyOf(check), centres: check.enabled ? check.centres : null, check };
}

/**
 * The guess stored by scene reading, from ThePornDB's chapters, then the
 * picture (only for videos without ThePornDB chapters), then the read
 * position chapters. The first that finds a point decides; outside the
 * limits it is no point at all rather than a worse guess from further down.
 */
export function readAction(input: {
  markers: { title: string; start: number }[];
  frames: Frame[];
  chapters: ReadChapter[];
  duration: number;
  centres: ActionCentres | null;
}): { start: number; source: "tpdb" | "picture" | "position" } | null {
  const { markers, frames, chapters, duration, centres } = input;
  const decide = (start: number | null, source: "tpdb" | "picture" | "position") => {
    const kept = acceptAction(start, duration);
    return kept === null ? null : { start: kept, source };
  };
  const fromChapters = actionFromChapters(markers);
  if (fromChapters !== null) return decide(fromChapters, "tpdb");
  if (markers.length === 0 && centres) {
    const fromPicture = actionFromFrames(frames, centres, duration);
    if (fromPicture !== null) return decide(fromPicture, "picture");
  }
  const firstPosition = chapters.find((c) => c.label !== null);
  if (firstPosition) return decide(firstPosition.start, "position");
  return null;
}

/**
 * The point the player is given, in the order above: by hand, ThePornDB's
 * chapters as they are now, then what scene reading stored. A stored
 * ThePornDB answer is ignored: the live chapters already had their say.
 */
export function chooseAction(input: {
  manual: number | null;
  markers: { title: string; start: number }[];
  stored: { start: number | null; source: string | null } | null;
  duration: number | null;
}): ActionPoint | null {
  const { manual, markers, stored, duration } = input;
  if (manual !== null) return { start: manual, source: "manual" };
  const fromChapters = actionFromChapters(markers);
  if (fromChapters !== null) {
    const kept = acceptAction(fromChapters, duration);
    return kept === null ? null : { start: kept, source: "tpdb" };
  }
  if (stored?.start != null && (stored.source === "picture" || stored.source === "position")) {
    return { start: stored.start, source: stored.source };
  }
  return null;
}

/** One video's action point, from its ThePornDB chapters (already loaded) and what's stored. */
export async function actionFor(
  mediaItemId: number,
  markers: { title: string; startSeconds: number }[],
): Promise<ActionPoint | null> {
  const [[item], [reading]] = await Promise.all([
    db
      .select({ manual: mediaItems.actionStartManual, duration: mediaItems.durationSeconds })
      .from(mediaItems)
      .where(eq(mediaItems.id, mediaItemId)),
    db
      .select({ start: videoReadings.actionStart, source: videoReadings.actionSource })
      .from(videoReadings)
      .where(eq(videoReadings.mediaItemId, mediaItemId)),
  ]);
  if (!item) return null;
  return chooseAction({
    manual: item.manual,
    markers: markers.map((m) => ({ title: m.title, start: m.startSeconds })),
    stored: reading ?? null,
    duration: item.duration,
  });
}

/** For tests: forget what was learned. */
export function resetActionForTest(): void {
  learned = null;
}
