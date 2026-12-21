// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import OpenAI from "openai";

/**
 * The one place the server talks to an AI model.
 *
 * Ollama runs the models on this Mac and speaks the same API as OpenAI at
 * /v1, so the official openai package works against it unchanged: switching
 * to another provider would only mean a different base URL. Nothing leaves
 * the machine while it points at Ollama.
 *
 * Opt-in like StashDB: nothing here does anything until OLLAMA_URL is set,
 * and every AI feature checks aiEnabled() first, so without it the app
 * behaves exactly as it did before AI existed.
 */

/** The embedding model, and how many numbers it returns per text. */
export const EMBED_MODEL = process.env.AI_EMBED_MODEL?.trim() || "nomic-embed-text";
export const EMBED_DIMENSIONS = 768;

function baseUrl(): string | null {
  const url = process.env.OLLAMA_URL?.trim();
  return url ? url.replace(/\/+$/, "") : null;
}

export function aiEnabled(): boolean {
  return baseUrl() !== null;
}

let client: OpenAI | null = null;

/** The shared client, for embeddings. Chat uses Ollama's own API (chat() below). */
export function aiClient(): OpenAI {
  const base = baseUrl();
  if (!base) throw new Error("AI is off: OLLAMA_URL is not set");
  client ??= new OpenAI({
    baseURL: `${base}/v1`,
    // Ollama ignores the key, but the package refuses to start without one.
    apiKey: "ollama",
    // A model loading for the first time can take a while; one that never
    // answers should not hang the queue for ever.
    timeout: 120_000,
    maxRetries: 1,
  });
  return client;
}

/**
 * The chat model behind Ask in ⌘K (ai/ask/), and how it is run.
 *
 * Sized for an 8 GB Mac by default: a 4B instruct model answers in seconds
 * and fits beside the app. Any Ollama model that supports tools can replace
 * it by setting AI_CHAT_MODEL; nothing else in the code names a model.
 */
export const CHAT_MODEL = process.env.AI_CHAT_MODEL?.trim() || "qwen3:4b-instruct-2507";

/**
 * Whether the model reasons before answering, for models that can:
 * off (the default: fastest, lightest), on, or auto (only for requests that
 * ask for an action or combine several conditions; see ai/ask/agent.ts).
 */
export type ThinkMode = "off" | "on" | "auto";
export function chatThinkMode(): ThinkMode {
  const value = process.env.AI_CHAT_THINK?.trim().toLowerCase();
  return value === "on" || value === "auto" ? value : "off";
}

/**
 * How long Ollama keeps the model loaded after an answer. Short, so it is
 * out of memory again soon after the last question and never sits there
 * while a video plays.
 */
export const CHAT_KEEP_ALIVE = process.env.AI_KEEP_ALIVE?.trim() || "2m";

/** One message in Ollama's native chat format. */
export type ChatMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string; tool_calls?: ChatToolCall[] }
  | { role: "tool"; content: string; tool_name: string };

export type ChatToolCall = { function: { name: string; arguments: Record<string, unknown> } };

export type ChatTool = {
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown> };
};

export type ChatReply = { content: string; toolCalls: ChatToolCall[] };

/** What the agent calls to talk to a model; a fake stands in for it in tests. */
export type ChatFn = (request: {
  messages: ChatMessage[];
  tools: ChatTool[];
  think: boolean;
  signal?: AbortSignal;
}) => Promise<ChatReply>;

/**
 * Ollama's own /api/chat rather than the OpenAI-style /v1 used for
 * embeddings: only the native API takes keep_alive and think, and both
 * matter on a small Mac.
 */
export const chat: ChatFn = async ({ messages, tools, think, signal }) => {
  const base = baseUrl();
  if (!base) throw new Error("AI is off: OLLAMA_URL is not set");
  const body: Record<string, unknown> = {
    model: CHAT_MODEL,
    messages,
    tools,
    stream: false,
    keep_alive: CHAT_KEEP_ALIVE,
    // Low temperature: the model is choosing tools and quoting results, not
    // writing fiction.
    options: { temperature: 0.2, num_ctx: 8192 },
  };
  // Sent only to models that can think: others reject the option outright.
  if ((await chatCapabilities()).thinking) body.think = think;

  const res = await fetch(`${base}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`The chat model answered ${res.status}${text ? `: ${text.slice(0, 200)}` : ""}`);
  }
  const data = (await res.json()) as {
    message?: { content?: string; tool_calls?: { function?: { name?: string; arguments?: unknown } }[] };
  };
  const toolCalls: ChatToolCall[] = [];
  for (const call of data.message?.tool_calls ?? []) {
    const name = call.function?.name;
    if (!name) continue;
    let args = call.function?.arguments;
    // Some models send the arguments as a JSON string rather than an object.
    if (typeof args === "string") {
      try {
        args = JSON.parse(args);
      } catch {
        args = {};
      }
    }
    toolCalls.push({
      function: { name, arguments: args && typeof args === "object" ? (args as Record<string, unknown>) : {} },
    });
  }
  return { content: data.message?.content ?? "", toolCalls };
};

type Capabilities = { installed: boolean; tools: boolean; thinking: boolean };
let capabilities: { value: Capabilities; at: number } | null = null;
/** A model pulled after boot is noticed within this long. */
const CAPABILITY_TTL_MS = 60_000;

/**
 * Whether the chat model is installed and can call tools, from Ollama's
 * /api/show. Remembered for a minute: Spotlight asks every time it opens.
 */
export async function chatCapabilities(): Promise<Capabilities> {
  if (capabilities && Date.now() - capabilities.at < CAPABILITY_TTL_MS) return capabilities.value;
  const base = baseUrl();
  let value: Capabilities = { installed: false, tools: false, thinking: false };
  if (base) {
    try {
      const res = await fetch(`${base}/api/show`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model: CHAT_MODEL }),
        signal: AbortSignal.timeout(5_000),
      });
      if (res.ok) {
        const data = (await res.json()) as { capabilities?: string[] };
        const caps = data.capabilities ?? [];
        value = { installed: true, tools: caps.includes("tools"), thinking: caps.includes("thinking") };
        if (!value.tools) {
          console.warn(`ai: ${CHAT_MODEL} can't call tools, so Ask is off. Pick a model with tool support (AI_CHAT_MODEL).`);
        }
      } else if (res.status === 404) {
        console.warn(`ai: ${CHAT_MODEL} isn't installed, so Ask is off. Run: ollama pull ${CHAT_MODEL}`);
      }
    } catch {
      // Ollama not running: Ask stays hidden until it is.
    }
  }
  capabilities = { value, at: Date.now() };
  return value;
}

/** Ask can be offered: AI on, the model installed and able to call tools. */
export async function chatReady(): Promise<boolean> {
  if (!aiEnabled()) return false;
  const caps = await chatCapabilities();
  return caps.installed && caps.tools;
}

/**
 * Turns each text into a vector: a list of EMBED_DIMENSIONS numbers whose
 * direction stands for its meaning. Similar texts get vectors pointing the
 * same way, which is all "More like this" needs.
 *
 * Several texts go in one request: far faster than one call each.
 */
export async function embed(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];

  const res = await aiClient().embeddings.create({
    model: EMBED_MODEL,
    input: texts,
    // Plain numbers. The package otherwise asks for a compact base64 form,
    // which not every OpenAI-compatible server returns.
    encoding_format: "float",
  });

  // Each result says which input it belongs to; sorted so vectors line up
  // with texts whatever order they arrive in.
  const vectors = [...res.data].sort((a, b) => a.index - b.index).map((d) => d.embedding);

  // Checked rather than trusted: a different model configured by mistake
  // returns a different size, which the vector(768) column would reject
  // anyway, but with a far less helpful message.
  if (vectors.length !== texts.length) {
    throw new Error("The model returned a different number of vectors than texts sent");
  }
  for (const v of vectors) {
    if (v.length !== EMBED_DIMENSIONS) {
      throw new Error(
        `${EMBED_MODEL} returned ${v.length} numbers; the database expects ${EMBED_DIMENSIONS}`,
      );
    }
  }
  return vectors;
}
