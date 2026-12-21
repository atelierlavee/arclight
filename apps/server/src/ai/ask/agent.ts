// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import type { ChatFn, ChatMessage, ThinkMode } from "../ollama.js";
import { ANSWER_NOW, systemPrompt } from "./prompt.js";
import { TOOL_NAMES, TOOLS, type AskContext, type ProposedAction, type ToolOutcome, type VideoSummary } from "./tools.js";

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

export type Turn = { role: "user" | "assistant"; text: string };

export type AskResult = {
  answer: string;
  itemIds: number[];
  actions: ProposedAction[];
  link: string | null;
};

export async function runAsk({
  chat,
  ctx,
  history,
  message,
  think,
  runTool,
}: {
  chat: ChatFn;
  ctx: AskContext;
  history: Turn[];
  message: string;
  think: ThinkMode;
  runTool: (ctx: AskContext, name: string, args: Record<string, unknown>) => Promise<ToolOutcome>;
}): Promise<AskResult> {
  const messages: ChatMessage[] = [
    { role: "system", content: systemPrompt(ctx.today, ctx.isOwner) },
    ...history.map((t) => ({ role: t.role, content: t.text }) as ChatMessage),
    { role: "user", content: message },
  ];
  const useThinking = think === "on" || (think === "auto" && needsThought(message));

  const seen: VideoSummary[] = [];
  const actions: ProposedAction[] = [];
  let link: string | null = null;
  let answer = "";

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    for (let step = 0; step <= MAX_STEPS; step++) {
      const last = step === MAX_STEPS;
      if (last) messages.push({ role: "user", content: ANSWER_NOW });
      const reply = await chat({
        messages,
        // No tools on the last round: the model has to answer.
        tools: last ? [] : TOOLS,
        think: useThinking,
        signal: controller.signal,
      });
      const calls = last ? [] : reply.toolCalls.slice(0, 3);
      if (calls.length === 0) {
        answer = clean(reply.content);
        break;
      }
      messages.push({ role: "assistant", content: reply.content, tool_calls: calls });
      for (const call of calls) {
        // A small model sometimes invents a tool. It's told so, and gets
        // another round to use a real one; nothing runs.
        if (!TOOL_NAMES.has(call.function.name)) {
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
        messages.push({ role: "tool", tool_name: call.function.name, content: cap(JSON.stringify(outcome.result)) });
      }
    }
  } finally {
    clearTimeout(timer);
  }

  if (!answer) {
    answer = actions.length ? "Here's what I'd do — confirm below." : "I couldn't find an answer to that.";
  }
  return { answer, itemIds: rowsFor(answer, seen), actions, link };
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

/** Thinking a model wrote into its answer, and stray whitespace, removed. */
function clean(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
}

function cap(text: string): string {
  return text.length > MAX_TOOL_CHARS ? `${text.slice(0, MAX_TOOL_CHARS)}…(cut)` : text;
}
