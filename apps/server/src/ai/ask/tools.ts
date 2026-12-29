// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import type { FastifyInstance } from "fastify";
import { and, desc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { db } from "../../db/client.js";
import {
  mediaFiles,
  mediaItemPerformers,
  mediaItems,
  performers,
  studios,
  watchLog,
  type AiChatAction,
} from "../../db/schema.js";
import { visibleItems } from "../../library/visibility.js";
import { smartRuleError, type SmartCondition, type SmartRule } from "../../collections/ruleCompiler.js";
import type { ChatTool } from "../ollama.js";
import { searchByMeaning } from "../semanticSearch.js";
import { visualSearchEnabled } from "../clip.js";
import { visualSearch } from "../visualSearch.js";
import { closestMemory, listMemories, memoryProblem, PROBLEM_TEXT, tidyMemory } from "./memories.js";
import { nameList, resolveName, resolveNames } from "./names.js";

/**
 * Ask's tools: the only way the model sees the library.
 *
 * Every read goes through the app's own routes, injected in-process with the
 * asker's session cookie, so the guard, visibility, profile scoping and
 * owner-only rules apply exactly as they do for the pages — the model can
 * never see more than the person asking could. Results are cut down to the
 * few fields a small model needs before it reads them.
 *
 * Nothing here changes anything. `suggest_action` only checks an action and
 * hands it to the client, which shows it as a card; the person confirms, and
 * the client runs it through the same route its own button would.
 */

export type AskContext = {
  app: FastifyInstance;
  cookie: string;
  profileId: number;
  isOwner: boolean;
  /** Today, YYYY-MM-DD, in the server's clock. */
  today: string;
};

/** A video as the model is shown it. */
export type VideoSummary = {
  id: number;
  title: string;
  studio?: string;
  performers?: string[];
  minutes?: number;
  released?: string;
  watched?: boolean;
  rating?: number;
  file?: string;
};

/** An action as suggested, before the person has confirmed or cancelled it. */
export type ProposedAction = { type: AiChatAction["type"]; [key: string]: unknown };

export type ToolOutcome = {
  /** What the model reads, as JSON. */
  result: unknown;
  /** Videos the answer may show as rows. */
  videos?: VideoSummary[];
  action?: ProposedAction;
  /** A page with the fuller view: Wanted, Feed, Sins. */
  link?: string;
  /** Photos and video moments found by what's in the picture (find_moments). */
  visual?: { photos: number[]; moments: { id: number; at: number }[] };
};

const MAX_VIDEOS = 10;

export const TOOLS: ChatTool[] = [
  {
    type: "function",
    function: {
      name: "find_videos",
      description:
        "Find videos in the library. Use filters for facts (who, studio, tags, length, watched, rating) and query for a description of what happens. Also answers where a video is.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Words or a description, e.g. 'nurse' or 'on vacation with her boyfriend'" },
          performers: { type: "array", items: { type: "string" } },
          tags: { type: "array", items: { type: "string" } },
          studio: { type: "string" },
          maxMinutes: { type: "number" },
          minMinutes: { type: "number" },
          watched: { type: "boolean", description: "true: finished; false: not finished" },
          minRating: { type: "number", description: "1-5 stars" },
          following: { type: "boolean", description: "only performers or studios I follow" },
          watchLater: { type: "boolean", description: "only my Watch Later list" },
          resolution: { type: "string", enum: ["sd", "hd", "fullhd", "4k"] },
          addedWithinDays: { type: "number" },
          sort: {
            type: "string",
            enum: ["newest", "released", "longest", "shortest", "rating", "played", "watched", "random"],
          },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "about",
      description:
        "Details of one video (chapters, cast, similar videos) or one performer (profile, career, my history with them, who they work with).",
      parameters: {
        type: "object",
        properties: {
          kind: { type: "string", enum: ["video", "performer"] },
          id: { type: "number" },
          name: { type: "string", description: "A video title or a performer name, when the id isn't known" },
        },
        required: ["kind"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "my_activity",
      description:
        "What I watched between two dates (default: the last 7 days) with minutes, top performers and studios; or kind=stats for my overall taste and following stats.",
      parameters: {
        type: "object",
        properties: {
          kind: { type: "string", enum: ["history", "stats"] },
          from: { type: "string", description: "YYYY-MM-DD" },
          to: { type: "string", description: "YYYY-MM-DD, inclusive" },
        },
        required: ["kind"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "stashdb",
      description:
        "From StashDB: kind=new for new releases from who I follow; kind=missing for scenes I don't have yet (all, or for one performer).",
      parameters: {
        type: "object",
        properties: {
          kind: { type: "string", enum: ["new", "missing"] },
          performer: { type: "string" },
        },
        required: ["kind"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "suggest_action",
      description:
        "Suggest a change for the user to confirm: watchLater, queue or play (videoIds), follow (performer or studio), addToCollection (collection + videoIds), createSmartCollection (name + filters), setMood (mood name, or 'Any mood'), remember or forget (text: one short line about the user). It is NOT done until the user confirms.",
      parameters: {
        type: "object",
        properties: {
          type: {
            type: "string",
            enum: ["watchLater", "queue", "play", "follow", "addToCollection", "createSmartCollection", "setMood", "remember", "forget"],
          },
          mood: { type: "string", description: "Tonight's mood for the picks, e.g. 'Rough', or 'Any mood'" },
          text: { type: "string", description: "For remember and forget, e.g. 'Doesn't like long intros'" },
          videoIds: { type: "array", items: { type: "number" } },
          performer: { type: "string" },
          studio: { type: "string" },
          collection: { type: "string", description: "Collection name" },
          name: { type: "string", description: "Name for a new smart collection" },
          tags: { type: "array", items: { type: "string" } },
          minRating: { type: "number" },
          maxMinutes: { type: "number" },
          minMinutes: { type: "number" },
          watched: { type: "boolean" },
          resolution: { type: "string", enum: ["sd", "hd", "fullhd", "4k"] },
        },
        required: ["type"],
      },
    },
  },
];

export const TOOL_NAMES = new Set(TOOLS.map((t) => t.function.name));

/**
 * Visual search as a tool. Offered only when the image index exists, so a
 * Mac without it doesn't pay for a sixth tool description in every prompt.
 */
const FIND_MOMENTS: ChatTool = {
  type: "function",
  function: {
    name: "find_moments",
    description:
      "Find photos and moments inside videos by what is visible in the picture: a place, clothing, a position, an act. Include a performer's name to search only their photos and videos.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "What the picture shows, e.g. 'in the shower' or 'Little Caprice in black lingerie'" },
      },
      required: ["query"],
    },
  },
};

/** The tools offered for this question. */
export function activeTools(): ChatTool[] {
  return visualSearchEnabled() ? [...TOOLS, FIND_MOMENTS] : TOOLS;
}

export function isTool(name: string): boolean {
  return TOOL_NAMES.has(name) || (name === "find_moments" && visualSearchEnabled());
}

/** Runs one tool call. Never throws: a failure is a result the model can report. */
export async function runTool(ctx: AskContext, name: string, args: Record<string, unknown>): Promise<ToolOutcome> {
  try {
    switch (name) {
      case "find_videos":
        return await findVideos(ctx, args);
      case "about":
        return await about(ctx, args);
      case "my_activity":
        return await myActivity(ctx, args);
      case "stashdb":
        return await stashDb(ctx, args);
      case "suggest_action":
        return await suggestAction(ctx, args);
      case "find_moments":
        return await findMoments(ctx, args);
      default:
        return { result: { error: `There is no tool called ${name}.` } };
    }
  } catch (err) {
    return { result: { error: err instanceof Error ? err.message : "That lookup failed." } };
  }
}

// ── Reads through the app's own routes ─────────────────────────────────────

async function get(ctx: AskContext, url: string): Promise<{ status: number; body: any }> {
  const res = await ctx.app.inject({
    method: "GET",
    url,
    // localhost, so the LAN switch treats it as the machine itself: the asker
    // already got past it to reach Ask.
    headers: { cookie: ctx.cookie, host: "localhost" },
  });
  let body: unknown = null;
  try {
    body = res.json();
  } catch {
    body = null;
  }
  return { status: res.statusCode, body };
}

function str(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}
function num(value: unknown): number | undefined {
  const n = typeof value === "string" ? Number(value) : value;
  return typeof n === "number" && Number.isFinite(n) ? n : undefined;
}
function bool(value: unknown): boolean | undefined {
  if (value === true || value === "true") return true;
  if (value === false || value === "false") return false;
  return undefined;
}

/** A row from /api/media-items (or detail) cut down to what the model needs. */
function summarise(row: any, files: Map<number, string>): VideoSummary {
  const out: VideoSummary = { id: Number(row.id), title: String(row.title ?? "") };
  if (row.studio) out.studio = row.studio;
  const cast = Array.isArray(row.performers) ? row.performers.map((p: any) => p?.name).filter(Boolean) : [];
  if (cast.length) out.performers = cast;
  if (row.durationSeconds) out.minutes = Math.round(row.durationSeconds / 60);
  if (row.releaseDate) out.released = String(row.releaseDate).slice(0, 10);
  if (typeof row.watched === "boolean") out.watched = row.watched;
  if (row.rating) out.rating = row.rating;
  const file = files.get(out.id);
  if (file) out.file = file;
  return out;
}

/**
 * Where each video's file is, for "where is…". Owner only: the folder layout
 * on disk is the owner's (the disk routes are owner-only too).
 */
async function filesFor(ctx: AskContext, ids: number[]): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  if (!ctx.isOwner || ids.length === 0) return out;
  const rows = await db
    .select({ id: mediaFiles.mediaItemId, path: mediaFiles.path })
    .from(mediaFiles)
    .where(inArray(mediaFiles.mediaItemId, ids));
  for (const row of rows) if (!out.has(row.id)) out.set(row.id, row.path);
  return out;
}

const PRONOUN = /^(her|him|them|it|that|this|those|these|she|he|they|hers|his|their)$/i;

async function findVideos(ctx: AskContext, args: Record<string, unknown>): Promise<ToolOutcome> {
  const notes: string[] = [];
  const params = new URLSearchParams({ type: "video", pageSize: "50" });

  const performerNames = await resolveNames("performer", nameList(args.performers));
  for (const miss of performerNames.missing) notes.push(`No performer called "${miss}" in the library.`);
  if (performerNames.found.length) params.set("performers", performerNames.found.map((p) => p.name).join(","));

  const tagNames = await resolveNames("tag", nameList(args.tags));
  for (const miss of tagNames.missing) notes.push(`No tag called "${miss}".`);
  if (tagNames.found.length) params.set("tags", tagNames.found.map((t) => t.name).join(","));

  const studioRaw = str(args.studio);
  if (studioRaw) {
    const studio = await resolveName("studio", studioRaw);
    if (studio) params.set("studio", studio.name);
    else notes.push(`No studio called "${studioRaw}".`);
  }

  const maxMinutes = num(args.maxMinutes);
  if (maxMinutes && maxMinutes > 0) params.set("maxDuration", String(Math.round(maxMinutes * 60)));
  const minMinutes = num(args.minMinutes);
  if (minMinutes && minMinutes > 0) params.set("minDuration", String(Math.round(minMinutes * 60)));
  const watched = bool(args.watched);
  if (watched !== undefined) params.set("watched", String(watched));
  const minRating = num(args.minRating);
  if (minRating && minRating >= 1 && minRating <= 5) params.set("minRating", String(Math.round(minRating)));
  if (bool(args.following)) params.set("following", "true");
  if (bool(args.watchLater)) params.set("watchLater", "true");
  const resolution = str(args.resolution);
  if (resolution) params.set("resolution", resolution);
  const within = num(args.addedWithinDays);
  if (within && within > 0) params.set("addedWithin", String(Math.round(within)));
  const sort = str(args.sort);
  if (sort) params.set("sort", sort);

  const hasFilters = [...params.keys()].some((k) => !["type", "pageSize", "sort"].includes(k));
  // "videos of her" comes through as query "her" beside the performer the
  // model worked out; a pronoun describes nothing.
  const rawQuery = str(args.query);
  const query = rawQuery && !PRONOUN.test(rawQuery) ? rawQuery : undefined;

  // A name the model couldn't place shouldn't turn into "no filter at all"
  // and answer with the whole library.
  const unresolvedOnly =
    !hasFilters && (performerNames.missing.length > 0 || tagNames.missing.length > 0 || (studioRaw && !params.has("studio")));
  if (unresolvedOnly && !query) return { result: { total: 0, videos: [], notes } };

  let rows: any[] = [];
  let total: number | undefined;

  if (query) {
    // By meaning (and by words, fused): ai/semanticSearch.ts. Falls back to
    // the plain word search when the embedding model isn't reachable.
    let meaningIds: number[] = [];
    try {
      meaningIds = (await searchByMeaning(query, ctx.profileId)).map((h) => h.id);
    } catch {
      meaningIds = [];
    }
    if (hasFilters) {
      // Both: the filtered list, with the ones that also match the
      // description first.
      const { body } = await get(ctx, `/api/media-items?${params}`);
      const filtered: any[] = body?.items ?? [];
      const rank = new Map(meaningIds.map((id, i) => [id, i]));
      rows = [...filtered].sort((a, b) => (rank.get(a.id) ?? 1e9) - (rank.get(b.id) ?? 1e9));
      total = body?.total ?? filtered.length;
      if (meaningIds.length && !filtered.some((r) => rank.has(r.id))) {
        notes.push("None of these match the description closely; they match the other conditions.");
      }
    } else if (meaningIds.length) {
      // Each row through the detail route, so visibility is the route's.
      rows = await rowsByIds(ctx, meaningIds);
      total = rows.length;
    } else {
      params.set("q", query);
      const { body } = await get(ctx, `/api/media-items?${params}`);
      rows = body?.items ?? [];
      total = body?.total ?? rows.length;
    }
  } else {
    const { body } = await get(ctx, `/api/media-items?${params}`);
    rows = body?.items ?? [];
    total = body?.total ?? rows.length;
  }

  const shown = rows.slice(0, MAX_VIDEOS);
  const files = await filesFor(ctx, shown.map((r) => Number(r.id)));
  const videos = shown.map((r) => summarise(r, files));
  return {
    result: { total: total ?? videos.length, videos, ...(notes.length ? { notes } : {}) },
    videos,
  };
}

/** Detail rows for ids, in that order, each fetched through the detail route. */
async function rowsByIds(ctx: AskContext, ids: number[]): Promise<any[]> {
  const out: any[] = [];
  for (const id of ids.slice(0, MAX_VIDEOS)) {
    const { status, body } = await get(ctx, `/api/media-items/${id}`);
    if (status === 200 && body?.itemType === "video") out.push(body);
  }
  return out;
}

async function findVideoId(ctx: AskContext, args: Record<string, unknown>): Promise<number | null> {
  const id = num(args.id);
  if (id && Number.isInteger(id) && id > 0) return id;
  const name = str(args.name);
  if (!name) return null;
  const { body } = await get(ctx, `/api/media-items?${new URLSearchParams({ type: "video", q: name, pageSize: "1" })}`);
  const first = body?.items?.[0];
  if (first) return Number(first.id);
  try {
    const [hit] = await searchByMeaning(name, ctx.profileId);
    return hit ? hit.id : null;
  } catch {
    return null;
  }
}

async function about(ctx: AskContext, args: Record<string, unknown>): Promise<ToolOutcome> {
  if (args.kind === "performer") return aboutPerformer(ctx, args);
  // A small model asks for kind=video with a performer's name when the chat
  // so far was about videos ("tell me about little caprice"). A name that is
  // exactly a performer's means the performer; a title that only contains a
  // name ("Little Caprice, Private Babe") still means the video.
  const name = str(args.name);
  if (name && num(args.id) === undefined) {
    const person = await resolveName("performer", name);
    if (person && person.name.toLowerCase() === name.replace(/\s+/g, " ").toLowerCase()) {
      return aboutPerformer(ctx, { id: person.id });
    }
  }

  const id = await findVideoId(ctx, args);
  if (!id) return { result: { error: "No video by that name or id." } };
  const detail = await get(ctx, `/api/media-items/${id}`);
  if (detail.status !== 200 || detail.body?.itemType !== "video") {
    return { result: { error: "No video by that name or id." } };
  }
  const [markers, related] = await Promise.all([
    get(ctx, `/api/media-items/${id}/markers`),
    get(ctx, `/api/media-items/${id}/related`),
  ]);
  const files = await filesFor(ctx, [id]);
  const video = summarise(detail.body, files);
  const chapters = (markers.body?.markers ?? []).slice(0, 20).map((m: any) => ({
    title: m.title,
    at: clock(m.startSeconds),
  }));
  const tags = (detail.body.tags ?? []).map((t: any) => t?.name).filter(Boolean).slice(0, 15);
  const similarRows: any[] = (related.body?.items ?? []).slice(0, 5);
  const similar = similarRows.map((r) => summarise(r, new Map()));
  const description = typeof detail.body.description === "string" ? detail.body.description.slice(0, 600) : undefined;
  return {
    result: {
      video: { ...video, ...(tags.length ? { tags } : {}), ...(description ? { description } : {}) },
      chapters,
      similar,
    },
    videos: [video, ...similar],
  };
}

function clock(seconds: unknown): string {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  const m = Math.floor(s / 60);
  return `${Math.floor(m / 60) ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}` : m}:${String(s % 60).padStart(2, "0")}`;
}

async function performerId(args: Record<string, unknown>, key = "name"): Promise<{ id: number; name: string } | null> {
  const id = num(args.id);
  if (id && Number.isInteger(id) && id > 0) {
    const [row] = await db.select({ id: performers.id, name: performers.name }).from(performers).where(eq(performers.id, id));
    if (row) return row;
  }
  const name = str(args[key]);
  return name ? resolveName("performer", name) : null;
}

async function aboutPerformer(ctx: AskContext, args: Record<string, unknown>): Promise<ToolOutcome> {
  const found = await performerId(args);
  if (!found) return { result: { error: "No performer by that name in the library." } };
  const [detail, career, history] = await Promise.all([
    get(ctx, `/api/performers/${found.id}`),
    get(ctx, `/api/performers/${found.id}/career`),
    get(ctx, `/api/performers/${found.id}/history`),
  ]);
  if (detail.status !== 200) return { result: { error: "No performer by that name in the library." } };
  const p = detail.body;
  const facts = pick(p, ["name", "gender", "birthdate", "country", "ethnicity", "hairColor", "eyeColor", "heightCm", "careerStart", "careerEnd", "measurements", "tattoos", "piercings", "videoCount"]);
  // Worked out here: a 4B model gets birthday arithmetic wrong.
  const age = ageOn(p.birthdate, ctx.today);
  if (age !== null) facts.age = age;
  if (p.bio) facts.bio = String(p.bio).slice(0, 400);
  if (p.followedAt) facts.following = true;
  const careerRows: any[] = career.body?.items ?? [];
  const videos = careerRows.slice(0, MAX_VIDEOS).map((r) => summarise(r, new Map()));
  return {
    result: {
      performer: facts,
      studios: (p.studios ?? []).slice(0, 8),
      workedWith: (p.coPerformers ?? []).slice(0, 8).map((c: any) => ({ name: c.name, together: c.count ?? c.together ?? c.videos })),
      watch: p.watch,
      myHistory: history.status === 200 ? compact(history.body) : undefined,
      videosInLibrary: videos,
    },
    videos,
    link: `/performer/${found.id}`,
  };
}

/** Whole years from a YYYY-MM-DD birthdate to today (YYYY-MM-DD). */
export function ageOn(birthdate: unknown, today: string): number | null {
  const born = typeof birthdate === "string" ? /^(\d{4})-(\d{2})-(\d{2})/.exec(birthdate) : null;
  const now = /^(\d{4})-(\d{2})-(\d{2})/.exec(today);
  if (!born || !now) return null;
  const age = Number(now[1]) - Number(born[1]) - (`${now[2]}${now[3]}` < `${born[2]}${born[3]}` ? 1 : 0);
  return age >= 0 && age < 130 ? age : null;
}

function pick(obj: any, keys: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of keys) if (obj?.[key] != null && obj[key] !== "") out[key] = obj[key];
  return out;
}

/** Arrays cut to ten, long text cut short, images and layout fields dropped. */
export function compact(value: unknown, depth = 0): unknown {
  if (depth > 4) return undefined;
  if (Array.isArray(value)) {
    const head = value.slice(0, 10).map((v) => compact(v, depth + 1));
    return value.length > 10 ? [...head, `…and ${value.length - 10} more`] : head;
  }
  if (typeof value === "string") return value.length > 300 ? `${value.slice(0, 300)}…` : value;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value)) {
      if (v == null || v === "" || NOISE.test(key)) continue;
      const c = compact(v, depth + 1);
      if (c !== undefined) out[key] = c;
    }
    return out;
  }
  return value;
}
const NOISE =
  /^(thumbnail.*|tileShape|extraMetadata|.*Source|.*Position[XY]?|.*Scale|color|image.*|banner.*|has(Image|Banner)|stashdb.*|libraryId|parentId|.*ItemId|representative.*|configured|checkedAt)$/;

// ── My activity: this profile's own watch log ──────────────────────────────

const DAY_MS = 24 * 60 * 60 * 1000;

function dateArg(value: unknown): Date | null {
  const s = str(value);
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(`${s}T00:00:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

async function myActivity(ctx: AskContext, args: Record<string, unknown>): Promise<ToolOutcome> {
  if (args.kind === "stats") {
    const [insights, following] = await Promise.all([get(ctx, "/api/insights"), get(ctx, "/api/following/stats")]);
    return {
      result: { taste: compact(insights.body), following: compact(following.body) },
      link: "/sins",
    };
  }

  // The hourly watch log (watch_log), the same record Sins and the diary sum
  // over. Counted here so the model only has to read the totals.
  const today = new Date(`${ctx.today}T00:00:00`);
  const to = dateArg(args.to) ?? today;
  const from = dateArg(args.from) ?? new Date(to.getTime() - 6 * DAY_MS);
  const end = new Date(to.getTime() + DAY_MS);
  const range = and(
    eq(watchLog.profileId, ctx.profileId),
    gte(watchLog.hour, from),
    lt(watchLog.hour, end),
    visibleItems(ctx.profileId),
  );

  const perVideo = await db
    .select({
      id: mediaItems.id,
      title: mediaItems.title,
      studio: studios.name,
      seconds: sql<number>`sum(${watchLog.seconds})::int`,
    })
    .from(watchLog)
    .innerJoin(mediaItems, eq(mediaItems.id, watchLog.mediaItemId))
    .leftJoin(studios, eq(studios.id, mediaItems.studioId))
    .where(range)
    .groupBy(mediaItems.id, mediaItems.title, studios.name)
    .orderBy(desc(sql`sum(${watchLog.seconds})`));

  const topPerformers = await db
    .select({ name: performers.name, seconds: sql<number>`sum(${watchLog.seconds})::int` })
    .from(watchLog)
    .innerJoin(mediaItems, eq(mediaItems.id, watchLog.mediaItemId))
    .innerJoin(mediaItemPerformers, eq(mediaItemPerformers.mediaItemId, mediaItems.id))
    .innerJoin(performers, eq(performers.id, mediaItemPerformers.performerId))
    .where(range)
    .groupBy(performers.name)
    .orderBy(desc(sql`sum(${watchLog.seconds})`))
    .limit(5);

  const studioMinutes = new Map<string, number>();
  for (const row of perVideo) {
    if (row.studio) studioMinutes.set(row.studio, (studioMinutes.get(row.studio) ?? 0) + row.seconds);
  }
  const topStudios = [...studioMinutes]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([name, seconds]) => ({ name, minutes: Math.round(seconds / 60) }));

  const totalSeconds = perVideo.reduce((sum, r) => sum + r.seconds, 0);
  const shown = perVideo.slice(0, MAX_VIDEOS);
  const videos: VideoSummary[] = shown.map((r) => ({ id: r.id, title: r.title, ...(r.studio ? { studio: r.studio } : {}), minutes: Math.round(r.seconds / 60) }));
  return {
    result: {
      from: iso(from),
      to: iso(to),
      videosWatched: perVideo.length,
      totalMinutes: Math.round(totalSeconds / 60),
      mostWatched: videos.map((v) => ({ id: v.id, title: v.title, minutesWatched: v.minutes })),
      topPerformers: topPerformers.map((p) => ({ name: p.name, minutes: Math.round(p.seconds / 60) })),
      topStudios,
    },
    videos: (await rowsByIds(ctx, shown.map((r) => r.id))).map((r) => summarise(r, new Map())),
    link: "/sins",
  };
}

function iso(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// ── StashDB: what's new and what's missing ─────────────────────────────────

async function stashDb(ctx: AskContext, args: Record<string, unknown>): Promise<ToolOutcome> {
  if (args.kind === "missing") {
    const performerName = str(args.performer);
    if (performerName) {
      const found = await resolveName("performer", performerName);
      if (!found) return { result: { error: `No performer called "${performerName}" in the library.` } };
      const { status, body } = await get(ctx, `/api/performers/${found.id}/missing-scenes`);
      if (status !== 200) return { result: { error: body?.error ?? "StashDB couldn't be reached." } };
      return { result: { performer: found.name, ...(compact(body) as object) }, link: "/wanted" };
    }
    const { body } = await get(ctx, "/api/stashdb/missing");
    if (body && body.configured === false) return { result: { error: "StashDB isn't set up (no API key)." } };
    return {
      result: {
        totalMissing: body?.total ?? 0,
        byPerformer: (body?.performers ?? []).slice(0, 10).map((g: any) => ({
          performer: g.performer?.name,
          missing: g.count,
          owned: g.owned,
          newest: (g.missing ?? []).slice(0, 3).map((s: any) => ({ title: s.title, date: s.date, studio: s.studioName })),
        })),
      },
      link: "/wanted",
    };
  }

  const [calendar, feed] = await Promise.all([
    get(ctx, "/api/stashdb/calendar"),
    get(ctx, "/api/following/feed"),
  ]);
  const scenes: any[] = calendar.body?.scenes ?? [];
  const recent = [...scenes]
    .sort((a, b) => String(b.date ?? "").localeCompare(String(a.date ?? "")))
    .slice(0, 10)
    .map((s) => ({
      title: s.title,
      date: s.date,
      studio: s.studioName,
      performers: s.performerNames,
      inLibrary: s.owned ?? s.inLibrary ?? undefined,
    }));
  return {
    result: {
      ...(calendar.body?.configured === false ? { note: "StashDB isn't set up (no API key)." } : {}),
      newOnStashDb: recent,
      newInLibrary: compact(feed.body),
    },
    link: "/feed",
  };
}

// ── Suggested actions: checked here, carried out by the client ─────────────

async function visibleIds(ctx: AskContext, ids: number[]): Promise<{ id: number; title: string }[]> {
  if (ids.length === 0) return [];
  const rows = await db
    .select({ id: mediaItems.id, title: mediaItems.title })
    .from(mediaItems)
    .where(and(inArray(mediaItems.id, ids), visibleItems(ctx.profileId)));
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

async function suggestAction(ctx: AskContext, args: Record<string, unknown>): Promise<ToolOutcome> {
  const type = str(args.type);
  const ids = (Array.isArray(args.videoIds) ? args.videoIds : [])
    .map((v) => num(v))
    .filter((v): v is number => v !== undefined && Number.isInteger(v) && v > 0)
    .slice(0, 20);

  switch (type) {
    case "watchLater":
    case "queue":
    case "play": {
      const videos = await visibleIds(ctx, ids);
      if (videos.length === 0) return { result: { error: "Find the videos first, then suggest this with their ids." } };
      return {
        result: { suggested: type, videos: videos.map((v) => v.title), note: "Shown to the user to confirm." },
        action: { type, videos },
      };
    }
    case "follow": {
      const performerName = str(args.performer);
      const studioName = str(args.studio);
      if (performerName) {
        const found = await resolveName("performer", performerName);
        if (!found) return { result: { error: `No performer called "${performerName}".` } };
        return {
          result: { suggested: "follow", performer: found.name, note: "Shown to the user to confirm." },
          action: { type: "follow", kind: "performer", id: found.id, name: found.name },
        };
      }
      if (studioName) {
        const found = await resolveName("studio", studioName);
        if (!found) return { result: { error: `No studio called "${studioName}".` } };
        return {
          result: { suggested: "follow", studio: found.name, note: "Shown to the user to confirm." },
          action: { type: "follow", kind: "studio", id: found.id, name: found.name },
        };
      }
      return { result: { error: "Say which performer or studio to follow." } };
    }
    case "addToCollection": {
      if (!ctx.isOwner) return { result: { error: "Only the owner profile can change collections." } };
      const wanted = str(args.collection);
      const { body } = await get(ctx, "/api/collections");
      const manual = (body?.collections ?? []).filter((c: any) => c.type === "manual");
      const match =
        manual.find((c: any) => String(c.name).toLowerCase() === wanted?.toLowerCase()) ??
        manual.find((c: any) => wanted && String(c.name).toLowerCase().includes(wanted.toLowerCase()));
      if (!match) {
        return { result: { error: `No collection called "${wanted ?? ""}".`, collections: manual.map((c: any) => c.name).slice(0, 20) } };
      }
      const videos = await visibleIds(ctx, ids);
      if (videos.length === 0) return { result: { error: "Find the videos first, then suggest this with their ids." } };
      return {
        result: { suggested: "addToCollection", collection: match.name, videos: videos.map((v) => v.title), note: "Shown to the user to confirm." },
        action: { type: "addToCollection", collection: { id: match.id, name: match.name }, videos },
      };
    }
    case "createSmartCollection": {
      if (!ctx.isOwner) return { result: { error: "Only the owner profile can create collections." } };
      const name = str(args.name);
      if (!name) return { result: { error: "Give the collection a name." } };
      const built = await smartRuleFrom(args);
      if ("error" in built) return { result: { error: built.error } };
      const problem = smartRuleError(built.rule);
      if (problem) return { result: { error: problem } };
      return {
        result: { suggested: "createSmartCollection", name, conditions: built.summary, note: "Shown to the user to confirm." },
        action: { type: "createSmartCollection", name: name.slice(0, 80), rule: built.rule, summary: built.summary },
      };
    }
    case "setMood":
      return suggestMood(ctx, str(args.mood));
    case "remember": {
      const text = tidyMemory(str(args.text) ?? "");
      const problem = memoryProblem(text, await listMemories(ctx.profileId));
      if (problem) return { result: { error: PROBLEM_TEXT[problem] } };
      return {
        result: { suggested: "remember", text, note: "Shown to the user to confirm. Not saved yet." },
        action: { type: "remember", text },
      };
    }
    case "forget": {
      const memories = await listMemories(ctx.profileId);
      const match = closestMemory(str(args.text) ?? "", memories);
      if (!match) return { result: { error: "Nothing like that is remembered.", remembered: memories.map((m) => m.text) } };
      return {
        result: { suggested: "forget", text: match.text, note: "Shown to the user to confirm. Not removed yet." },
        action: { type: "forget", id: match.id, text: match.text },
      };
    }
    default:
      return { result: { error: "Unknown action. Use watchLater, queue, play, follow, addToCollection, createSmartCollection, setMood, remember or forget." } };
  }
}

/** Matches "any", "none", "no mood" and the like: back to Any mood. */
const ANY_MOOD = /^(any( mood)?|none|no mood|off|clear|reset|normal)$/i;

/**
 * Tonight's mood (library/tasteMoods.ts), matched by name among this
 * profile's own moods: exactly, then by a word in common, so "something
 * slow" finds "Slow & sensual". The client sets it on confirm.
 */
async function suggestMood(ctx: AskContext, wanted: string | undefined): Promise<ToolOutcome> {
  const { status, body } = await get(ctx, "/api/taste/moods");
  if (status !== 200) return { result: { error: "Moods aren't available here." } };
  const moods: { id: number; name: string }[] = (body?.moods ?? []).map((m: any) => ({ id: Number(m.id), name: String(m.name) }));
  const names = ["Any mood", ...moods.map((m) => m.name)];
  if (!wanted) return { result: { error: "Say which mood.", moods: names } };
  if (ANY_MOOD.test(wanted.trim())) {
    return {
      result: { suggested: "setMood", mood: "Any mood", note: "Shown to the user to confirm." },
      action: { type: "setMood", mood: null },
    };
  }
  const lower = wanted.toLowerCase();
  const words = (text: string) => text.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2);
  const match =
    moods.find((m) => m.name.toLowerCase() === lower) ??
    moods.find((m) => m.name.toLowerCase().includes(lower) || lower.includes(m.name.toLowerCase())) ??
    moods.find((m) => words(m.name).some((w) => words(wanted).includes(w)));
  if (!match) return { result: { error: `No mood called "${wanted}".`, moods: names } };
  return {
    result: { suggested: "setMood", mood: match.name, note: "Shown to the user to confirm." },
    action: { type: "setMood", mood: { id: match.id, name: match.name } },
  };
}

/**
 * The smart-collection rule for a few plain conditions, built here rather
 * than by the model: a small model writing the rule format itself gets it
 * wrong too often. Every condition is one the rule compiler already knows.
 */
export async function smartRuleFrom(
  args: Record<string, unknown>,
): Promise<{ rule: SmartRule; summary: string[] } | { error: string }> {
  const conditions: SmartCondition[] = [{ field: "itemType", op: "eq", value: "video" }];
  const summary: string[] = [];
  if (nameList(args.performers).length || str(args.performer)) {
    return { error: "Smart collections can't pick performers. Use tags, studio, rating, length, watched or resolution." };
  }
  for (const raw of nameList(args.tags)) {
    const tag = await resolveName("tag", raw);
    if (!tag) return { error: `No tag called "${raw}".` };
    conditions.push({ field: "tags", op: "contains", value: tag.name });
    summary.push(`tagged ${tag.name}`);
  }
  const studioRaw = str(args.studio);
  if (studioRaw) {
    const studio = await resolveName("studio", studioRaw);
    if (!studio) return { error: `No studio called "${studioRaw}".` };
    conditions.push({ field: "studio", op: "eq", value: studio.name });
    summary.push(`from ${studio.name}`);
  }
  const minRating = num(args.minRating);
  if (minRating && minRating >= 1 && minRating <= 5) {
    conditions.push({ field: "rating", op: "gte", value: Math.round(minRating) });
    summary.push(`rated ${Math.round(minRating)}★ or more`);
  }
  const minMinutes = num(args.minMinutes);
  if (minMinutes && minMinutes > 0) {
    conditions.push({ field: "durationMinutes", op: "gte", value: Math.round(minMinutes) });
    summary.push(`at least ${Math.round(minMinutes)} min`);
  }
  const maxMinutes = num(args.maxMinutes);
  if (maxMinutes && maxMinutes > 0) {
    conditions.push({ field: "durationMinutes", op: "lte", value: Math.round(maxMinutes) });
    summary.push(`at most ${Math.round(maxMinutes)} min`);
  }
  const watched = bool(args.watched);
  if (watched !== undefined) {
    conditions.push({ field: "watched", op: "eq", value: watched });
    summary.push(watched ? "watched" : "not watched");
  }
  const resolution = str(args.resolution);
  if (resolution === "sd" || resolution === "hd" || resolution === "fullhd" || resolution === "4k") {
    conditions.push({ field: "resolution", op: "eq", value: resolution });
    summary.push(resolution === "4k" ? "4K" : resolution === "fullhd" ? "Full HD" : resolution.toUpperCase());
  }
  if (summary.length === 0) return { error: "Say what the collection should hold: tags, studio, rating, length, watched or resolution." };
  return { rule: { op: "AND", conditions }, summary };
}

// ── Visual search ──────────────────────────────────────────────────────────

async function findMoments(ctx: AskContext, args: Record<string, unknown>): Promise<ToolOutcome> {
  if (!visualSearchEnabled()) return { result: { error: "Searching by picture is off." } };
  const query = str(args.query);
  if (!query) return { result: { error: "Say what the picture should show." } };
  const found = await visualSearch(query, ctx.profileId);
  if (!found.photos.length && !found.moments.length) {
    return { result: { found: 0, note: "Nothing in the photos or videos looks like that." } };
  }
  const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  return {
    result: {
      moments: found.moments.map((m) => ({ videoId: m.id, title: m.title, at: clock(m.atSeconds) })),
      photos: found.photos.map((p) => ({ photoId: p.id, album: p.albumTitle })),
      note: "The app shows these as rows under your answer; say briefly what was found.",
    },
    visual: { photos: found.photos.map((p) => p.id), moments: found.moments.map((m) => ({ id: m.id, at: m.atSeconds })) },
  };
}
