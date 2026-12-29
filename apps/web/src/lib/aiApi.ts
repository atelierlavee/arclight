// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import type { ItemHit } from "@/components/searchRows";
import type { MomentHit, PhotoHit } from "./visualApi";

/**
 * Ask in ⌘K: the chatbot (server: api/ai.ts, ai/ask/).
 *
 * The server answers and suggests; this side carries out a suggestion only
 * after it is confirmed, through the same calls the app's own buttons make.
 */

/** `visual`: visual search is on (photos and moments in ⌘K, More like this for photos). */
export type AiStatus = { ask: boolean; model: string | null; saving: boolean; visual?: boolean };

export type AskAction =
  | { type: "watchLater" | "queue" | "play"; videos: { id: number; title: string }[]; outcome?: Outcome }
  | { type: "follow"; kind: "performer" | "studio"; id: number; name: string; outcome?: Outcome }
  | {
      type: "addToCollection";
      collection: { id: number; name: string };
      videos: { id: number; title: string }[];
      outcome?: Outcome;
    }
  | { type: "createSmartCollection"; name: string; rule: unknown; summary: string[]; outcome?: Outcome }
  /** Tonight's mood for the taste engine; null is Any mood. */
  | { type: "setMood"; mood: { id: number; name: string } | null; outcome?: Outcome }
  /** What Ask remembers about this profile: a line to save, or a saved one to delete. */
  | { type: "remember"; text: string; outcome?: Outcome }
  | { type: "forget"; id: number; text: string; outcome?: Outcome };

export type Outcome = "confirmed" | "cancelled" | null;

export type AskMessage = {
  /** Null for a question, and for anything asked under private viewing. */
  id: number | null;
  role: "user" | "assistant";
  text: string;
  items: ItemHit[];
  actions: AskAction[];
  link: string | null;
  /** Photos and video moments found by what's in the picture. */
  photos?: PhotoHit[];
  moments?: MomentHit[];
};

/** The conversation open in Ask: a saved chat's id (null until saved, or under private viewing). */
export type AskThread = { chatId: number | null; messages: AskMessage[] };
export const EMPTY_THREAD: AskThread = { chatId: null, messages: [] };

export type ChatSummary = { id: number; title: string; updatedAt: string };

async function json<T>(res: Response, what: string): Promise<T> {
  if (!res.ok) {
    const detail = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(detail?.error ?? `${what} failed: ${res.status}`);
  }
  return res.json() as Promise<T>;
}

const JSON_HEADERS = { "Content-Type": "application/json" };

/** Never throws: with AI unreachable, Ask is simply not offered. */
/**
 * Position chapters (server: library/positionChapters.ts): how many videos
 * with ThePornDB chapters it learns from, and which positions it names.
 * Null when visual search is off.
 */
export type PositionStatus = {
  chapteredVideos: number;
  needed: number;
  checkedAt: string | null;
  positions: { name: string; precision: number; examples: number; videos: number; recognised: boolean }[];
};

export async function fetchPositionStatus(): Promise<PositionStatus | null> {
  const res = await fetch("/api/ai/positions");
  if (!res.ok) return null;
  return ((await res.json()) as { positions: PositionStatus | null }).positions;
}

export async function fetchAiStatus(): Promise<AiStatus> {
  try {
    const res = await fetch("/api/ai/status");
    if (!res.ok) return { ask: false, model: null, saving: false };
    return (await res.json()) as AiStatus;
  } catch {
    return { ask: false, model: null, saving: false };
  }
}

export async function ask(
  chatId: number | null,
  message: string,
): Promise<{ enabled?: false; chatId: number | null; message: AskMessage }> {
  const res = await fetch("/api/ai/ask", {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({ chatId, message }),
  });
  return json(res, "Ask");
}

export async function fetchChats(): Promise<ChatSummary[]> {
  return (await json<{ chats: ChatSummary[] }>(await fetch("/api/ai/chats"), "Loading chats")).chats;
}

export async function fetchChat(id: number): Promise<{ chat: ChatSummary; messages: AskMessage[] }> {
  return json(await fetch(`/api/ai/chats/${id}`), "Loading the chat");
}

export async function renameChat(id: number, title: string): Promise<void> {
  await json(
    await fetch(`/api/ai/chats/${id}`, { method: "PATCH", headers: JSON_HEADERS, body: JSON.stringify({ title }) }),
    "Renaming",
  );
}

export async function deleteChat(id: number): Promise<void> {
  await json(await fetch(`/api/ai/chats/${id}`, { method: "DELETE" }), "Deleting the chat");
}

export async function deleteAllChats(): Promise<void> {
  await json(await fetch("/api/ai/chats", { method: "DELETE" }), "Deleting chats");
}

export async function recordOutcome(chatId: number, messageId: number, index: number, outcome: "confirmed" | "cancelled") {
  // Best effort: the action itself already happened (or didn't); losing the
  // note of it only means the card offers it again in a reopened chat.
  await fetch(`/api/ai/chats/${chatId}/actions`, {
    method: "PUT",
    headers: JSON_HEADERS,
    body: JSON.stringify({ messageId, index, outcome }),
  }).catch(() => undefined);
}

export const KEEP_CHOICES = [
  { days: 7, label: "7 days" },
  { days: 30, label: "30 days" },
  { days: 90, label: "90 days" },
  { days: 0, label: "Until I delete them" },
] as const;

export async function fetchAiSettings(): Promise<{ keepChatsDays: number }> {
  return json(await fetch("/api/ai/settings"), "Loading Ask settings");
}

export async function saveAiSettings(keepChatsDays: number): Promise<{ keepChatsDays: number }> {
  return json(
    await fetch("/api/ai/settings", { method: "PUT", headers: JSON_HEADERS, body: JSON.stringify({ keepChatsDays }) }),
    "Saving",
  );
}

/** The button under an answer that opens the page with the fuller view. */
export function linkLabel(link: string): string {
  if (link.startsWith("/performer/")) return "Open their page";
  const names: Record<string, string> = { "/wanted": "Open Wanted", "/feed": "Open Feed", "/sins": "Open Sins" };
  return names[link] ?? "Open";
}

/** Something Ask remembers about this profile (server: ai/ask/memories.ts). */
export type AskMemory = { id: number; text: string };
export const MAX_MEMORY_CHARS = 120;

export async function fetchMemories(): Promise<{ memories: AskMemory[]; max: number }> {
  return json(await fetch("/api/ai/memories"), "Loading what Ask remembers");
}

export async function addMemory(text: string): Promise<AskMemory> {
  return json(
    await fetch("/api/ai/memories", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ text }) }),
    "Saving that",
  );
}

export async function updateMemory(id: number, text: string): Promise<AskMemory> {
  return json(
    await fetch(`/api/ai/memories/${id}`, { method: "PUT", headers: JSON_HEADERS, body: JSON.stringify({ text }) }),
    "Saving that",
  );
}

/** One memory, or all of them with null. */
export async function deleteMemory(id: number | null): Promise<void> {
  await json(await fetch(id === null ? "/api/ai/memories" : `/api/ai/memories/${id}`, { method: "DELETE" }), "Deleting that");
}
