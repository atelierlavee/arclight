// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { and, asc, eq } from "drizzle-orm";
import { db } from "../../db/client.js";
import { askMemories } from "../../db/schema.js";
import { serialized } from "../../auth/serialize.js";
import { performersIn, words } from "./names.js";

/**
 * What Ask remembers about a profile.
 *
 * Only lines the person wrote in Settings or confirmed on a card: the model
 * can suggest one, never save one. Few and short, because a small model
 * reads all of them again with every question.
 *
 * Every function takes the profile, so someone else's memory is simply not
 * found. The decoy can't reach the routes (auth/ownerRoutes.ts).
 */

export const MAX_MEMORIES = 10;
export const MAX_MEMORY_CHARS = 120;

export type Memory = { id: number; text: string };

export type MemoryProblem = "empty" | "long" | "duplicate" | "full" | "missing";

export const PROBLEM_TEXT: Record<MemoryProblem, string> = {
  empty: "Write something to remember.",
  long: `Keep it under ${MAX_MEMORY_CHARS} characters.`,
  duplicate: "Ask already remembers that.",
  full: `Ask remembers ${MAX_MEMORIES} things at most. Delete one in Settings › Personal to make room.`,
  missing: "Not found",
};

/** One line, whatever was pasted: a line break could pass for a new instruction in the prompt. */
export function tidyMemory(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

export async function listMemories(profileId: number): Promise<Memory[]> {
  return db
    .select({ id: askMemories.id, text: askMemories.text })
    .from(askMemories)
    .where(eq(askMemories.profileId, profileId))
    .orderBy(asc(askMemories.id));
}

/** Why `text` can't be saved among `existing`, or null when it can. */
export function memoryProblem(text: string, existing: Memory[], editing?: number): MemoryProblem | null {
  if (!text) return "empty";
  if (text.length > MAX_MEMORY_CHARS) return "long";
  const others = existing.filter((m) => m.id !== editing);
  if (others.some((m) => m.text.toLowerCase() === text.toLowerCase())) return "duplicate";
  if (editing === undefined && others.length >= MAX_MEMORIES) return "full";
  return null;
}

type Saved = { memory: Memory } | { problem: MemoryProblem };

export async function addMemory(profileId: number, raw: string): Promise<Saved> {
  // One at a time per profile: two quick saves would both see room for one.
  return serialized(`ask-memory-${profileId}`, async () => {
    const text = tidyMemory(raw);
    const problem = memoryProblem(text, await listMemories(profileId));
    if (problem) return { problem };
    const [memory] = await db
      .insert(askMemories)
      .values({ profileId, text })
      .returning({ id: askMemories.id, text: askMemories.text });
    return { memory };
  });
}

export async function updateMemory(profileId: number, id: number, raw: string): Promise<Saved> {
  return serialized(`ask-memory-${profileId}`, async () => {
    const text = tidyMemory(raw);
    const existing = await listMemories(profileId);
    if (!existing.some((m) => m.id === id)) return { problem: "missing" };
    const problem = memoryProblem(text, existing, id);
    if (problem) return { problem };
    const [memory] = await db
      .update(askMemories)
      .set({ text, updatedAt: new Date() })
      .where(and(eq(askMemories.id, id), eq(askMemories.profileId, profileId)))
      .returning({ id: askMemories.id, text: askMemories.text });
    return memory ? { memory } : { problem: "missing" };
  });
}

export async function removeMemory(profileId: number, id: number): Promise<boolean> {
  const removed = await db
    .delete(askMemories)
    .where(and(eq(askMemories.id, id), eq(askMemories.profileId, profileId)))
    .returning({ id: askMemories.id });
  return removed.length > 0;
}

export async function clearMemories(profileId: number): Promise<number> {
  const removed = await db
    .delete(askMemories)
    .where(eq(askMemories.profileId, profileId))
    .returning({ id: askMemories.id });
  return removed.length;
}

/** Too common to say which memory is meant. */
const SMALL_WORDS = new Set(["i", "my", "me", "the", "a", "an", "is", "are", "that", "to", "of", "and", "you", "your", "user", "it", "do", "dont", "don", "t", "s", "like", "likes", "about"]);

/** The memory "forget that I hate POV" means: the one sharing most of its words, or null. */
export function closestMemory(wanted: string, memories: Memory[]): Memory | null {
  const exact = memories.find((m) => m.text.toLowerCase() === tidyMemory(wanted).toLowerCase());
  if (exact) return exact;
  const keys = (text: string) => new Set(words(text).split(" ").filter((w) => w && !SMALL_WORDS.has(w)));
  const target = keys(wanted);
  let best: { memory: Memory; score: number } | null = null;
  for (const memory of memories) {
    const shared = [...keys(memory.text)].filter((w) => target.has(w)).length;
    if (shared > 0 && (!best || shared > best.score)) best = { memory, score: shared };
  }
  return best?.memory ?? null;
}

/**
 * The memories as the model reads them. A muse named in one is given with
 * her id, so "my favourite" can be looked up like a name typed in the
 * question.
 */
export async function memoryLines(profileId: number): Promise<string[]> {
  const lines: string[] = [];
  for (const { text } of await listMemories(profileId)) {
    const named = await performersIn(text);
    lines.push(named.length ? `${text} (${named.map((p) => `${p.name} is performer id ${p.id}`).join("; ")})` : text);
  }
  return lines;
}
