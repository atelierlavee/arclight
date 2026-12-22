// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { type FastifyInstance, type FastifyRequest } from "fastify";
import { and, inArray } from "drizzle-orm";
import { profileId } from "../auth/profileContext.js";
import { aiEnabled, chat, chatReady, chatThinkMode, CHAT_MODEL } from "../ai/ollama.js";
import { vectorsReady } from "../ai/vectorStore.js";
import { searchByMeaning } from "../ai/semanticSearch.js";
import { runAsk } from "../ai/ask/agent.js";
import { performersIn } from "../ai/ask/names.js";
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
import { mediaItems } from "../db/schema.js";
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
  }));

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
    try {
      result = await runAsk({
        chat,
        ctx: askContext(request),
        history: chatId === null ? [] : await recentTurns(profile, chatId),
        message,
        think: chatThinkMode(),
        runTool,
        mentioned: await performersIn(message),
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
    }

    let saved: { chatId: number; messageId: number } | null = null;
    if (!privateViewing) {
      saved = await saveExchange(profile, chatId, message, {
        text: result.answer,
        itemIds: result.itemIds,
        actions: result.actions,
        link: result.link,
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
}
