// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "../../db/client.js";
import { aiChatMessages, aiChats, mediaItems, type AiChatAction, type AiChatVisual } from "../../db/schema.js";
import { getProfileSetting, setProfileSetting } from "../../library/profileSettings.js";
import { visibleItems } from "../../library/visibility.js";
import type { Turn } from "./agent.js";

/**
 * Saved Ask conversations, one profile's at a time.
 *
 * Every function takes the profile and checks the chat belongs to it, so a
 * route can pass ids straight from the request: someone else's chat is
 * simply "not found". The routes never save for the decoy (it can't reach
 * them) or under private viewing (api/ai.ts).
 */

/** How many earlier turns go back to the model with a follow-up. */
export const HISTORY_TURNS = 4;
/** Each earlier turn is cut to this before it goes back to the model. */
const HISTORY_CHARS = 500;
/** The last answer's videos named back to the model, at most. */
const SHOWN_VIDEOS = 8;
const TITLE_CHARS = 60;

export const KEEP_CHOICES = [7, 30, 90, 0] as const;
/** Days a chat is kept after its last message; 0 keeps it until deleted. */
export type KeepDays = (typeof KEEP_CHOICES)[number];
export const DEFAULT_KEEP_DAYS: KeepDays = 30;

export async function keepChatsDays(profileId: number): Promise<KeepDays> {
  const value = (await getProfileSetting(profileId, "ai")) as { keepChatsDays?: unknown } | null;
  const days = value?.keepChatsDays;
  return KEEP_CHOICES.includes(days as KeepDays) ? (days as KeepDays) : DEFAULT_KEEP_DAYS;
}

export async function setKeepChatsDays(profileId: number, days: KeepDays): Promise<void> {
  const current = ((await getProfileSetting(profileId, "ai")) as Record<string, unknown> | null) ?? {};
  await setProfileSetting(profileId, "ai", { ...current, keepChatsDays: days });
}

export function titleFrom(question: string): string {
  const flat = question.replace(/\s+/g, " ").trim();
  return flat.length > TITLE_CHARS ? `${flat.slice(0, TITLE_CHARS - 1).replace(/\s+\S*$/, "")}…` : flat || "Chat";
}

async function owned(profileId: number, chatId: number) {
  const [chat] = await db
    .select()
    .from(aiChats)
    .where(and(eq(aiChats.id, chatId), eq(aiChats.profileId, profileId)));
  return chat ?? null;
}

export async function chatExists(profileId: number, chatId: number): Promise<boolean> {
  return (await owned(profileId, chatId)) !== null;
}

/** The last few turns of a chat, oldest first, for a follow-up. */
export async function recentTurns(profileId: number, chatId: number): Promise<Turn[]> {
  if (!(await owned(profileId, chatId))) return [];
  const rows = await db
    .select({ role: aiChatMessages.role, text: aiChatMessages.text, itemIds: aiChatMessages.itemIds })
    .from(aiChatMessages)
    .where(eq(aiChatMessages.chatId, chatId))
    .orderBy(desc(aiChatMessages.id))
    .limit(HISTORY_TURNS * 2);
  const turns: Turn[] = [...rows].reverse().map((r) => ({ role: r.role, text: r.text.slice(0, HISTORY_CHARS) }));

  // The last answer's videos, by title, for "play the second one" (rows are
  // newest first). Those deleted, hidden or sent back to the inbox since
  // simply drop out: the model never sees a title the profile can't.
  const lastAnswer = rows.find((r) => r.role === "assistant");
  const ids = (lastAnswer?.itemIds ?? []).filter((id) => Number.isInteger(id)).slice(0, SHOWN_VIDEOS);
  if (lastAnswer && ids.length) {
    const found = await db
      .select({ id: mediaItems.id, title: mediaItems.title })
      .from(mediaItems)
      .where(and(inArray(mediaItems.id, ids), visibleItems(profileId)));
    const byId = new Map(found.map((v) => [v.id, v.title]));
    const shown = ids.flatMap((id) => (byId.has(id) ? [{ id, title: byId.get(id)! }] : []));
    const turn = [...turns].reverse().find((t) => t.role === "assistant");
    if (turn && shown.length) turn.shown = shown;
  }
  return turns;
}

/**
 * Saves one question and its answer, starting the chat if there isn't one.
 * Returns the chat's id and the answer's message id (for its actions).
 */
export async function saveExchange(
  profileId: number,
  chatId: number | null,
  question: string,
  answer: { text: string; itemIds: number[]; actions: AiChatAction[]; link: string | null; visual?: AiChatVisual },
): Promise<{ chatId: number; messageId: number }> {
  return db.transaction(async (tx) => {
    let id = chatId;
    if (id === null) {
      const [chat] = await tx.insert(aiChats).values({ profileId, title: titleFrom(question) }).returning({ id: aiChats.id });
      id = chat.id;
    } else {
      await tx.update(aiChats).set({ updatedAt: new Date() }).where(and(eq(aiChats.id, id), eq(aiChats.profileId, profileId)));
    }
    await tx.insert(aiChatMessages).values({ chatId: id, role: "user", text: question });
    const [message] = await tx
      .insert(aiChatMessages)
      .values({
        chatId: id,
        role: "assistant",
        text: answer.text,
        itemIds: answer.itemIds,
        actions: answer.actions.map((a) => ({ ...a, outcome: null })),
        link: answer.link,
        visual: answer.visual ?? { photos: [], moments: [] },
      })
      .returning({ id: aiChatMessages.id });
    return { chatId: id, messageId: message.id };
  });
}

export async function listChats(profileId: number) {
  return db
    .select({ id: aiChats.id, title: aiChats.title, updatedAt: aiChats.updatedAt })
    .from(aiChats)
    .where(eq(aiChats.profileId, profileId))
    .orderBy(desc(aiChats.updatedAt))
    .limit(100);
}

export async function chatMessages(profileId: number, chatId: number) {
  const chat = await owned(profileId, chatId);
  if (!chat) return null;
  const messages = await db
    .select()
    .from(aiChatMessages)
    .where(eq(aiChatMessages.chatId, chatId))
    .orderBy(asc(aiChatMessages.id));
  return { chat: { id: chat.id, title: chat.title, updatedAt: chat.updatedAt }, messages };
}

export async function renameChat(profileId: number, chatId: number, title: string): Promise<boolean> {
  const rows = await db
    .update(aiChats)
    .set({ title: title.slice(0, 100) })
    .where(and(eq(aiChats.id, chatId), eq(aiChats.profileId, profileId)))
    .returning({ id: aiChats.id });
  return rows.length > 0;
}

export async function deleteChat(profileId: number, chatId: number): Promise<boolean> {
  const rows = await db
    .delete(aiChats)
    .where(and(eq(aiChats.id, chatId), eq(aiChats.profileId, profileId)))
    .returning({ id: aiChats.id });
  return rows.length > 0;
}

export async function deleteAllChats(profileId: number): Promise<void> {
  await db.delete(aiChats).where(eq(aiChats.profileId, profileId));
}

/** Records that the person confirmed or cancelled one of an answer's actions. */
export async function setActionOutcome(
  profileId: number,
  chatId: number,
  messageId: number,
  index: number,
  outcome: "confirmed" | "cancelled",
): Promise<boolean> {
  if (!(await owned(profileId, chatId))) return false;
  const [message] = await db
    .select({ actions: aiChatMessages.actions })
    .from(aiChatMessages)
    .where(and(eq(aiChatMessages.id, messageId), eq(aiChatMessages.chatId, chatId), eq(aiChatMessages.role, "assistant")));
  if (!message || index < 0 || index >= message.actions.length) return false;
  const actions = message.actions.map((a, i) => (i === index ? { ...a, outcome } : a));
  await db.update(aiChatMessages).set({ actions }).where(eq(aiChatMessages.id, messageId));
  return true;
}

/**
 * Deletes every chat older than its profile's Keep chats choice (30 days
 * unless chosen otherwise; 0 means never). One statement for all profiles.
 */
export async function pruneChats(): Promise<number> {
  const result = await db.execute(sql`
    with keep as (
      select c.id,
             coalesce(
               (select (ps.value ->> 'keepChatsDays')::int
                from profile_settings ps
                where ps.profile_id = c.profile_id and ps.key = 'ai'
                  and (ps.value ->> 'keepChatsDays') ~ '^[0-9]+$'),
               ${DEFAULT_KEEP_DAYS}
             ) as days,
             c.updated_at
      from ai_chats c
    )
    delete from ai_chats where id in (
      select id from keep where days > 0 and updated_at < now() - make_interval(days => days)
    )
  `);
  return result.rowCount ?? 0;
}

const PRUNE_INTERVAL_MS = 24 * 60 * 60 * 1000;

/** Prunes at boot and once a day after. */
export function startChatPruneSchedule(): void {
  const run = () =>
    pruneChats().catch((err) => console.warn("ai: pruning old chats failed:", err instanceof Error ? err.message : err));
  void run();
  setInterval(run, PRUNE_INTERVAL_MS).unref();
}
