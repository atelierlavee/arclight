// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import { and, inArray } from "drizzle-orm";
import { profileId } from "../auth/profileContext.js";
import { aiEnabled, chat, chatReady, chatThinkMode, CHAT_MODEL } from "../ai/ollama.js";
import { vectorsReady } from "../ai/vectorStore.js";
import { searchByMeaning } from "../ai/semanticSearch.js";
import { runAsk } from "../ai/ask/agent.js";
import { beginAsk, endAsk } from "../ai/busy.js";
import { visualSearchEnabled } from "../ai/clip.js";
import { positionStatus } from "../library/positionChapters.js";
import {
  momentForPhoto,
  photoHasVideo,
  photosForMoment,
  similarMoments,
  similarPhotos,
  visualByIds,
  visualSearch,
  type VisualResults,
} from "../ai/visualSearch.js";
import { performersIn } from "../ai/ask/names.js";
import {
  addMemory,
  clearMemories,
  listMemories,
  MAX_MEMORIES,
  memoryLines,
  PROBLEM_TEXT,
  removeMemory,
  updateMemory,
  type MemoryProblem,
} from "../ai/ask/memories.js";
import { logActivity } from "../activity/log.js";
import { runTool, type AskContext } from "../ai/ask/tools.js";
import {
  chatExists,
  chatMessages,
  deleteAllChats,
  deleteChat,
  KEEP_CHOICES,
  keepChatsDays,
  listChats,
  recentTurns,
  renameChat,
  saveExchange,
  setActionOutcome,
  setKeepChatsDays,
  type KeepDays,
} from "../ai/ask/chats.js";
import { db } from "../db/client.js";
import { mediaItems, type AiChatVisual } from "../db/schema.js";
import { visibleItems } from "../library/visibility.js";
import { fetchPerformersByItemIds, fetchSearchRowDetails, parseId } from "./mediaItemQueries.js";

/** Shorter than this, a query has too little meaning to place. */
const MIN_QUERY_LENGTH = 3;
/** Longer than any description someone types; keeps one request bounded. */
const MAX_QUERY_LENGTH = 500;
/** One question to Ask. */
const MAX_QUESTION_LENGTH = 500;

/**
 * The videos for `ids`, in that order, as Spotlight draws its rows. Only
 * those this profile can see now: a saved answer reopened later drops what
 * has since been hidden, deleted or gone missing.
 */
async function searchRows(ids: number[], profile: number) {
  if (ids.length === 0) return [];
  const rows = await db
    .select({
      id: mediaItems.id,
      title: mediaItems.title,
      description: mediaItems.description,
      thumbnailFile: mediaItems.thumbnailFile,
      thumbnailPositionX: mediaItems.thumbnailPositionX,
      thumbnailPositionY: mediaItems.thumbnailPositionY,
      thumbnailScale: mediaItems.thumbnailScale,
      tileShape: mediaItems.tileShape,
      releaseDate: mediaItems.releaseDate,
    })
    .from(mediaItems)
    .where(and(inArray(mediaItems.id, ids), visibleItems(profile)));
  const byId = new Map(rows.map((r) => [r.id, r]));
  const visible = ids.flatMap((id) => byId.get(id) ?? []);
  const performersByItemId = await fetchPerformersByItemIds(visible.map((r) => r.id));
  const detailsByItemId = await fetchSearchRowDetails(visible.map((r) => r.id));
  return visible.map((row) => ({
    ...row,
    ...detailsByItemId.get(row.id),
    performers: performersByItemId.get(row.id) ?? [],
  }));
}

function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function askContext(request: FastifyRequest): AskContext {
  return {
    app: request.server,
    cookie: request.headers.cookie ?? "",
    profileId: profileId(request),
    isOwner: request.profile?.isOwner === true,
    today: today(),
  };
}

export async function aiRoutes(app: FastifyInstance): Promise<void> {
  /**
   * Spotlight's "By meaning" group: videos matching what the query
   * describes rather than the words in it (ai/semanticSearch.ts).
   *
   * With AI off, or the model unreachable, an empty list rather than an
   * error: the group simply doesn't appear, and the rest of Spotlight is
   * untouched. Same item shape as /api/search/suggestions, so the client
   * draws them with the same row.
   */
  app.get<{ Querystring: { q?: string } }>("/api/search/meaning", async (request) => {
    const query = request.query.q?.trim().slice(0, MAX_QUERY_LENGTH) ?? "";
    if (!aiEnabled() || !vectorsReady() || query.length < MIN_QUERY_LENGTH) return { items: [] };

    let hits;
    try {
      hits = await searchByMeaning(query, profileId(request));
    } catch (err) {
      request.log.warn({ err }, "search by meaning failed");
      return { items: [] };
    }

    const performersByItemId = await fetchPerformersByItemIds(hits.map((h) => h.id));
    const detailsByItemId = await fetchSearchRowDetails(hits.map((h) => h.id));
    return {
      items: hits.map((hit) => ({
        ...hit,
        ...detailsByItemId.get(hit.id),
        performers: performersByItemId.get(hit.id) ?? [],
      })),
    };
  });

  /**
   * Whether ⌘K offers Ask: AI on, and the chat model installed and able to
   * call tools. The decoy is answered "no" before this runs
   * (auth/ownerRoutes.ts).
   */
  app.get("/api/ai/status", async (request) => ({
    ask: await chatReady(),
    model: CHAT_MODEL,
    // Answers are asked and shown either way; this says whether they're kept.
    saving: !request.user?.privateViewing,
    // Visual search (photos and moments in ⌘K, More like this in the photo
    // viewer): local AI on and pgvector there. Results appear as the index fills.
    visual: visualSearchEnabled(),
  }));

  /**
   * Position chapters (library/positionChapters.ts): how many videos with
   * ThePornDB chapters are indexed to learn from, and which positions the
   * self-check lets it name, with how often each was right. Read-only; null
   * when visual search is off. The decoy never reaches it (auth/ownerRoutes.ts).
   */
  app.get("/api/ai/positions", async () => ({
    positions: visualSearchEnabled() ? await positionStatus() : null,
  }));

  /**
   * Visual search: photos and video moments showing what the words describe
   * (ai/visualSearch.ts). Empty, never an error, when it's off or the model
   * can't run, like search by meaning.
   */
  app.get<{ Querystring: { q?: string } }>("/api/search/visual", async (request) => {
    const query = request.query.q?.trim().slice(0, MAX_QUERY_LENGTH) ?? "";
    if (!visualSearchEnabled() || query.length < MIN_QUERY_LENGTH) return { photos: [], moments: [] };
    try {
      return withPerformers(await visualSearch(query, profileId(request)));
    } catch (err) {
      request.log.warn({ err }, "visual search failed");
      return { photos: [], moments: [] };
    }
  });

  /** Photos that look like this one, from other albums. */
  app.get<{ Params: { id: string } }>("/api/photos/:id/similar", async (request) => {
    const id = parseId(request.params.id);
    if (id === null || !visualSearchEnabled()) return { photos: [] };
    try {
      return { photos: await similarPhotos(id, profileId(request)) };
    } catch (err) {
      request.log.warn({ err }, "similar photos failed");
      return { photos: [] };
    }
  });

  /**
   * More like this moment: other videos with a frame that looks like this
   * second of this one, optionally only one muse's. `reason` says why the
   * list is empty.
   */
  app.get<{ Params: { id: string }; Querystring: { t?: string; performerId?: string } }>(
    "/api/media-items/:id/similar-moments",
    async (request, reply) => {
      const id = parseId(request.params.id);
      const at = secondsFrom(request.query.t);
      const performerId = request.query.performerId === undefined ? undefined : parseId(request.query.performerId);
      if (at === null || performerId === null) {
        reply.code(400);
        return { error: "t must be a number of seconds, and performerId a muse's id" };
      }
      if (!visualSearchEnabled()) return { moments: [], reason: "nothing" };
      let found;
      try {
        found = id === null ? null : await similarMoments(id, at, profileId(request), performerId);
      } catch (err) {
        request.log.warn({ err }, "similar moments failed");
        return { moments: [], reason: "nothing" };
      }
      if (!found) {
        reply.code(404);
        return { error: "Not found" };
      }
      const { moments } = await withPerformers({ photos: [], moments: found.moments });
      return { moments, reason: found.reason };
    },
  );

  /** The photos of this video's own set that look most like this second of it. */
  app.get<{ Params: { id: string }; Querystring: { t?: string } }>(
    "/api/media-items/:id/matching-photos",
    async (request, reply) => {
      const id = parseId(request.params.id);
      const at = secondsFrom(request.query.t);
      if (at === null) {
        reply.code(400);
        return { error: "t must be a number of seconds" };
      }
      if (!visualSearchEnabled()) return { photos: [], reason: "nothing" };
      let found;
      try {
        found = id === null ? null : await photosForMoment(id, at, profileId(request));
      } catch (err) {
        request.log.warn({ err }, "matching photos failed");
        return { photos: [], reason: "nothing" };
      }
      if (!found) {
        reply.code(404);
        return { error: "Not found" };
      }
      return found;
    },
  );

  /**
   * Find in video: the second of the photo's own video that looks most like
   * it. With check=1, only whether there is a video to look in, which is
   * cheap enough to ask for every photo opened.
   */
  app.get<{ Params: { id: string }; Querystring: { check?: string } }>("/api/photos/:id/moment", async (request) => {
    const id = parseId(request.params.id);
    const available = id !== null && visualSearchEnabled() && (await photoHasVideo(id, profileId(request)));
    if (request.query.check !== undefined) return { available };
    if (id === null || !available) return { available, moment: null, reason: "noVideo" };
    try {
      return { available, ...(await momentForPhoto(id, profileId(request))) };
    } catch (err) {
      request.log.warn({ err }, "photo to moment failed");
      return { available, moment: null, reason: "nothing" };
    }
  });

  /**
   * One question to Ask (ai/ask/agent.ts). With a chatId it's a follow-up
   * and the model sees that chat's last few turns.
   *
   * Saved unless private viewing is on — then the answer is shown and
   * forgotten, and chatId comes back null.
   */
  app.post<{ Body: { chatId?: unknown; message?: unknown } }>("/api/ai/ask", async (request, reply) => {
    const message = typeof request.body.message === "string" ? request.body.message.trim() : "";
    if (!message) {
      reply.code(400);
      return { error: "Ask something first." };
    }
    if (message.length > MAX_QUESTION_LENGTH) {
      reply.code(400);
      return { error: `Keep it under ${MAX_QUESTION_LENGTH} characters.` };
    }
    if (!(await chatReady())) return { enabled: false };

    const profile = profileId(request);
    let chatId: number | null = null;
    if (request.body.chatId != null) {
      chatId = parseId(String(request.body.chatId));
      if (chatId === null || !(await chatExists(profile, chatId))) {
        reply.code(404);
        return { error: "That chat no longer exists." };
      }
    }

    const privateViewing = request.user?.privateViewing === true;
    let result;
    // The visual index waits while an answer is being worked out (ai/busy.ts).
    beginAsk();
    try {
      result = await runAsk({
        chat,
        ctx: askContext(request),
        history: chatId === null ? [] : await recentTurns(profile, chatId),
        message,
        think: chatThinkMode(),
        runTool,
        mentioned: await performersIn(message),
        memories: await memoryLines(profile),
      });
    } catch (err) {
      request.log.warn({ err }, "ask failed");
      const timedOut = err instanceof Error && err.name === "AbortError";
      reply.code(503);
      return {
        error: timedOut
          ? "That took too long. Try a shorter question, or ask again now the model is loaded."
          : "The chat model isn't answering. Check that Ollama is running.",
      };
    } finally {
      endAsk();
    }

    let saved: { chatId: number; messageId: number } | null = null;
    if (!privateViewing) {
      saved = await saveExchange(profile, chatId, message, {
        text: result.answer,
        itemIds: result.itemIds,
        actions: result.actions,
        link: result.link,
        visual: result.visual,
      });
    }
    return {
      chatId: saved?.chatId ?? null,
      message: {
        id: saved?.messageId ?? null,
        role: "assistant",
        text: result.answer,
        items: await searchRows(result.itemIds, profile),
        actions: result.actions.map((a) => ({ ...a, outcome: null })),
        link: result.link,
        ...(await visualRows(result.visual, profile)),
      },
    };
  });

  app.get("/api/ai/chats", async (request) => ({ chats: await listChats(profileId(request)) }));

  app.get<{ Params: { id: string } }>("/api/ai/chats/:id", async (request, reply) => {
    const profile = profileId(request);
    const found = await chatMessages(profile, Number(request.params.id));
    if (!found) {
      reply.code(404);
      return { error: "Not found" };
    }
    const messages = [];
    for (const m of found.messages) {
      messages.push({
        id: m.id,
        role: m.role,
        text: m.text,
        items: m.role === "assistant" ? await searchRows(m.itemIds, profile) : [],
        actions: m.actions,
        link: m.link,
        ...(m.role === "assistant" ? await visualRows(m.visual, profile) : { photos: [], moments: [] }),
        createdAt: m.createdAt,
      });
    }
    return { chat: found.chat, messages };
  });

  app.patch<{ Params: { id: string }; Body: { title?: unknown } }>("/api/ai/chats/:id", async (request, reply) => {
    const title = typeof request.body.title === "string" ? request.body.title.trim() : "";
    if (!title) {
      reply.code(400);
      return { error: "Give the chat a name." };
    }
    if (!(await renameChat(profileId(request), Number(request.params.id), title))) {
      reply.code(404);
      return { error: "Not found" };
    }
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>("/api/ai/chats/:id", async (request, reply) => {
    if (!(await deleteChat(profileId(request), Number(request.params.id)))) {
      reply.code(404);
      return { error: "Not found" };
    }
    return { ok: true };
  });

  app.delete("/api/ai/chats", async (request) => {
    await deleteAllChats(profileId(request));
    return { ok: true };
  });

  /** Remembers whether a suggested action was confirmed or cancelled. */
  app.put<{ Params: { id: string }; Body: { messageId?: unknown; index?: unknown; outcome?: unknown } }>(
    "/api/ai/chats/:id/actions",
    async (request, reply) => {
      const messageId = parseId(String(request.body.messageId ?? ""));
      const index = Number(request.body.index);
      const outcome = request.body.outcome;
      if (messageId === null || !Number.isInteger(index) || (outcome !== "confirmed" && outcome !== "cancelled")) {
        reply.code(400);
        return { error: "messageId, index and outcome (confirmed or cancelled) are required" };
      }
      const ok = await setActionOutcome(profileId(request), Number(request.params.id), messageId, index, outcome);
      if (!ok) {
        reply.code(404);
        return { error: "Not found" };
      }
      return { ok: true };
    },
  );

  app.get("/api/ai/settings", async (request) => ({ keepChatsDays: await keepChatsDays(profileId(request)) }));

  app.put<{ Body: { keepChatsDays?: unknown } }>("/api/ai/settings", async (request, reply) => {
    const days = request.body.keepChatsDays;
    if (!KEEP_CHOICES.includes(days as KeepDays)) {
      reply.code(400);
      return { error: `keepChatsDays must be one of ${KEEP_CHOICES.join(", ")}` };
    }
    await setKeepChatsDays(profileId(request), days as KeepDays);
    return { keepChatsDays: days };
  });

  // ── What Ask remembers (ai/ask/memories.ts) ──────────────────────────────
  // The activity log says a memory changed, never what it says.

  app.get("/api/ai/memories", async (request) => ({
    memories: await listMemories(profileId(request)),
    max: MAX_MEMORIES,
  }));

  app.post<{ Body: { text?: unknown } }>("/api/ai/memories", async (request, reply) => {
    const text = typeof request.body?.text === "string" ? request.body.text : "";
    const saved = await addMemory(profileId(request), text);
    if ("problem" in saved) return refuseMemory(reply, saved.problem);
    await logActivity("settings", "Ask memory added");
    reply.code(201);
    return saved.memory;
  });

  app.put<{ Params: { id: string }; Body: { text?: unknown } }>("/api/ai/memories/:id", async (request, reply) => {
    const id = parseId(request.params.id);
    const text = typeof request.body?.text === "string" ? request.body.text : "";
    const saved =
      id === null ? { problem: "missing" as const } : await updateMemory(profileId(request), id, text);
    if ("problem" in saved) return refuseMemory(reply, saved.problem);
    await logActivity("settings", "Ask memory changed");
    return saved.memory;
  });

  app.delete<{ Params: { id: string } }>("/api/ai/memories/:id", async (request, reply) => {
    const id = parseId(request.params.id);
    if (id === null || !(await removeMemory(profileId(request), id))) return refuseMemory(reply, "missing");
    await logActivity("settings", "Ask memory removed");
    return { ok: true };
  });

  app.delete("/api/ai/memories", async (request) => {
    const removed = await clearMemories(profileId(request));
    if (removed > 0) await logActivity("settings", "Ask memories cleared");
    return { ok: true };
  });
}

function refuseMemory(reply: FastifyReply, problem: MemoryProblem) {
  reply.code(problem === "missing" ? 404 : problem === "duplicate" || problem === "full" ? 409 : 400);
  return { error: PROBLEM_TEXT[problem] };
}

/** A second in a video from a query string; null when it isn't one. */
function secondsFrom(raw: string | undefined): number | null {
  const at = raw === undefined || raw.trim() === "" ? NaN : Number(raw);
  return Number.isFinite(at) && at >= 0 && at < 1e6 ? Math.floor(at) : null;
}

/** A moment row also names who is in the video, like the other video rows. */
async function withPerformers(found: VisualResults) {
  const cast = await fetchPerformersByItemIds(found.moments.map((m) => m.id));
  return {
    photos: found.photos,
    moments: found.moments.map((m) => ({ ...m, performers: (cast.get(m.id) ?? []).map(({ id, name }) => ({ id, name })) })),
  };
}

/** An answer's photos and moments, as this profile can see them now. */
async function visualRows(visual: AiChatVisual | null | undefined, profile: number) {
  if (!visual || (!visual.photos.length && !visual.moments.length)) return { photos: [], moments: [] };
  return withPerformers(await visualByIds(visual.photos, visual.moments, profile));
}
