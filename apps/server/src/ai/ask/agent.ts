// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import type { ChatFn, ChatMessage, ThinkMode } from "../ollama.js";
import type { AiChatVisual } from "../../db/schema.js";
import { ANSWER_NOW, LOOK_IT_UP, systemPrompt } from "./prompt.js";
import { activeTools, isTool, type AskContext, type ProposedAction, type ToolOutcome, type VideoSummary } from "./tools.js";

/**
 * One question to Ask, start to finish.
 *
 * The model never answers from memory. It asks for tools, this runs them
 * (ai/ask/tools.ts), hands back their results, and repeats until the model
 * writes its answer — at most MAX_STEPS rounds, so a confused small model
 * can't loop for ever on an 8 GB Mac.
 *
 * What the person sees is assembled here, not taken from the model's text:
 * the rows are videos a tool actually returned, the actions are ones a tool
 * checked, and the link is the page the last tool pointed to. A clumsy
 * sentence can't add a video that isn't there.
 */

export const MAX_STEPS = 4;
/** Generous: the first question after a while also loads the model. */
export const TIMEOUT_MS = 90_000;
/** What the model reads of one tool result; the rest is cut. */
const MAX_TOOL_CHARS = 3_500;
/** Rows shown under one answer. */
export const MAX_ROWS = 8;

/** An earlier turn of the chat; an answer also carries the videos it showed. */
export type Turn = { role: "user" | "assistant"; text: string; shown?: { id: number; title: string }[] };

export type AskResult = {
  answer: string;
  itemIds: number[];
  actions: ProposedAction[];
  link: string | null;
  /** Photos and moments from find_moments, shown under the answer. */
  visual: AiChatVisual;
};

export async function runAsk({
  chat,
  ctx,
  history,
  message,
  think,
  runTool,
  mentioned = [],
  memories = [],
}: {
  chat: ChatFn;
  ctx: AskContext;
  history: Turn[];
  message: string;
  think: ThinkMode;
  runTool: (ctx: AskContext, name: string, args: Record<string, unknown>) => Promise<ToolOutcome>;
  /** Performers the question names, found by the server (ai/ask/names.ts). */
  mentioned?: { id: number; name: string }[];
  /** What this profile asked to have remembered (ai/ask/memories.ts). */
  memories?: string[];
}): Promise<AskResult> {
  const messages: ChatMessage[] = [
    { role: "system", content: systemPrompt(ctx.today, ctx.isOwner, memories) },
    { role: "user", content: withContext(message, history, mentioned) },
  ];
  const useThinking = think === "on" || (think === "auto" && needsThought(message));

  const seen: VideoSummary[] = [];
  const actions: ProposedAction[] = [];
  let link: string | null = null;
  const visual: AiChatVisual = { photos: [], moments: [] };
  let answer = "";
  let looked = false;
  let nudged = false;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    for (let step = 0; step <= MAX_STEPS; step++) {
      const last = step === MAX_STEPS;
      if (last) messages.push({ role: "user", content: ANSWER_NOW });
      const reply = await chat({
        messages,
        // No tools on the last round: the model has to answer.
        tools: last ? [] : activeTools(),
        think: useThinking,
        signal: controller.signal,
      });
      const calls = last ? [] : reply.toolCalls.slice(0, 3);
      if (calls.length === 0) {
        // Facts without a single lookup are made up, and so is anything said
        // about a named performer: send it back once.
        if (!last && !looked && !nudged && (mentioned.length > 0 || soundsLikeFacts(reply.content))) {
          nudged = true;
          messages.push({ role: "assistant", content: reply.content }, { role: "user", content: LOOK_IT_UP });
          continue;
        }
        answer = clean(reply.content);
        break;
      }
      looked = true;
      messages.push({ role: "assistant", content: reply.content, tool_calls: calls });
      for (const call of calls) {
        // A small model sometimes invents a tool. It's told so, and gets
        // another round to use a real one; nothing runs.
        if (!isTool(call.function.name)) {
          messages.push({
            role: "tool",
            tool_name: call.function.name,
            content: JSON.stringify({ error: `There is no tool called ${call.function.name}.` }),
          });
          continue;
        }
        const outcome = await runTool(ctx, call.function.name, call.function.arguments);
        if (outcome.videos) {
          for (const v of outcome.videos) if (!seen.some((s) => s.id === v.id)) seen.push(v);
        }
        if (outcome.action && actions.length < 5) actions.push(outcome.action);
        if (outcome.link) link = outcome.link;
        if (outcome.visual) {
          for (const id of outcome.visual.photos) if (!visual.photos.includes(id) && visual.photos.length < MAX_ROWS) visual.photos.push(id);
          for (const m of outcome.visual.moments) {
            if (!visual.moments.some((v) => v.id === m.id) && visual.moments.length < MAX_ROWS) visual.moments.push(m);
          }
        }
        messages.push({ role: "tool", tool_name: call.function.name, content: cap(JSON.stringify(outcome.result)) });
      }
    }
  } finally {
    clearTimeout(timer);
  }

  if (!answer) {
    answer = actions.length ? "Here's what I'd do — confirm below." : "I couldn't find an answer to that.";
  }
  return { answer, itemIds: rowsFor(answer, seen), actions, link, visual };
}

/** Earlier questions passed back with a follow-up, newest last. */
const CONTEXT_QUESTIONS = 3;
const CONTEXT_CHARS = 200;

/**
 * The question, with what came before it folded in as a note.
 *
 * Earlier answers are not sent back as chat turns. A 4B model that sees
 * itself answer without tools copies that, and from then on writes videos
 * and performers from memory. Once one answer is made up, every later one
 * in the chat is too. So the model gets the earlier questions (to work out
 * "her" or "that one") and the videos the last answer showed, by id and
 * title, which a tool really returned. It never sees an earlier answer's
 * wording.
 */
export function withContext(message: string, history: Turn[], mentioned: { id: number; name: string }[] = []): string {
  const named = mentioned.length
    ? `${mentioned.map((p) => `${p.name} is a performer in the library (id ${p.id})`).join("; ")}. Look them up before saying anything about them: about (kind performer) for who they are, find_videos for their videos.\n\n`
    : "";
  return named + earlier(message, history);
}

function earlier(message: string, history: Turn[]): string {
  const questions = history
    .filter((t) => t.role === "user")
    .map((t) => t.text.replace(/\s+/g, " ").trim().slice(0, CONTEXT_CHARS))
    .filter(Boolean)
    .slice(-CONTEXT_QUESTIONS);
  const shown = [...history].reverse().find((t) => t.role === "assistant")?.shown ?? [];
  if (!questions.length && !shown.length) return message;

  const lines = [
    "Earlier in this chat. Use it only to work out what words like \"her\", \"them\" or \"the second one\" mean; look every fact up again with the tools.",
  ];
  if (questions.length) {
    lines.push(`- The previous question: "${questions.at(-1)}"`);
    if (questions.length > 1) {
      lines.push(`- Before that: ${questions.slice(0, -1).map((q) => `"${q}"`).join(", ")}`);
    }
  }
  if (shown.length) {
    lines.push(`- Videos the last answer showed: ${shown.map((v, i) => `${i + 1}. ${v.title} (id ${v.id})`).join("; ")}`);
  }
  return `${lines.join("\n")}\n\nThe question now: ${message}`;
}

/**
 * The videos to show under the answer. When the answer names some of the
 * videos the tools found, those, in the order named; otherwise everything
 * the tools found, in the order found — a list answer ("you have 12") is
 * usually about all of them.
 */
export function rowsFor(answer: string, seen: VideoSummary[]): number[] {
  const text = answer.toLowerCase();
  const named = seen
    .filter((v) => v.title.length >= 3 && text.includes(v.title.toLowerCase()))
    .sort((a, b) => text.indexOf(a.title.toLowerCase()) - text.indexOf(b.title.toLowerCase()));
  return (named.length ? named : seen).slice(0, MAX_ROWS).map((v) => v.id);
}

/**
 * Whether a question is worth thinking about first, for AI_CHAT_THINK=auto:
 * it asks for a change, or stacks several conditions.
 */
export function needsThought(message: string): boolean {
  const text = message.toLowerCase();
  if (/\b(add|put|queue|play|follow|make|create|collection)\b/.test(text)) return true;
  const cues = text.match(/\b(under|over|less|more|than|minutes?|mins?|not|haven'?t|never|with|from|rated|stars?|and|but|only)\b/g);
  return (cues?.length ?? 0) >= 4;
}

/**
 * Whether an answer states things only a lookup could know: a bold or quoted
 * title, a running time, a year, or a list. "I can find videos for you"
 * doesn't; "**Hot in the Bedroom** (28 min, 2013)" and "1. "The Night Shift""
 * do. A list of what Ask can do is caught too, and costs one needless lookup:
 * cheaper than an invented video.
 */
export function soundsLikeFacts(text: string): boolean {
  const body = clean(text);
  if (/\*\*[^*]+\*\*|\b\d+\s?(min|mins|minutes)\b|\b(19|20)\d{2}\b/i.test(body)) return true;
  if (/["“][^"”\n]{3,}["”]/.test(body.replace(/["“](her|him|them|that|it)["”]/gi, ""))) return true;
  return (body.match(/^\s*(\d+[.)]|[-*•])\s+\S/gm)?.length ?? 0) >= 2;
}

/** Thinking a model wrote into its answer, and stray whitespace, removed. */
function clean(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
}

function cap(text: string): string {
  return text.length > MAX_TOOL_CHARS ? `${text.slice(0, MAX_TOOL_CHARS)}…(cut)` : text;
}
