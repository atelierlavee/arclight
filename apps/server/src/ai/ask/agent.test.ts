// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import type { ChatFn, ChatReply } from "../ollama.js";
import { MAX_STEPS, needsThought, rowsFor, runAsk, soundsLikeFacts, withContext } from "./agent.js";
import type { AskContext, ToolOutcome } from "./tools.js";

const ctx = { profileId: 1, isOwner: true, today: "2026-12-21" } as AskContext;

/** A model that answers from a script, one reply per call, and records what it was sent. */
function scripted(replies: ChatReply[]) {
  const calls: Parameters<ChatFn>[0][] = [];
  const chat: ChatFn = async (request) => {
    calls.push({ ...request, messages: [...request.messages] });
    return replies[Math.min(calls.length - 1, replies.length - 1)];
  };
  return { chat, calls };
}

const call = (name: string, args: Record<string, unknown> = {}) => ({ function: { name, arguments: args } });

describe("runAsk", () => {
  it("runs the tools the model asks for and answers with what they found", async () => {
    const { chat, calls } = scripted([
      { content: "", toolCalls: [call("find_videos", { performers: ["riley"] })] },
      { content: "You have 2 unfinished scenes with Riley Reid.", toolCalls: [] },
    ]);
    const ran: string[] = [];
    const runTool = async (_ctx: AskContext, name: string): Promise<ToolOutcome> => {
      ran.push(name);
      return { result: { total: 2 }, videos: [{ id: 7, title: "Poolside" }, { id: 9, title: "Late Check-in" }] };
    };
    const result = await runAsk({ chat, ctx, history: [], message: "riley?", think: "off", runTool });
    expect(ran).toEqual(["find_videos"]);
    expect(result.answer).toBe("You have 2 unfinished scenes with Riley Reid.");
    expect(result.itemIds).toEqual([7, 9]);
    // The tool's result went back to the model.
    expect(calls[1].messages.at(-1)).toMatchObject({ role: "tool", tool_name: "find_videos" });
  });

  it("stops after MAX_STEPS rounds of tools and makes the model answer", async () => {
    const { chat, calls } = scripted([{ content: "", toolCalls: [call("find_videos")] }]);
    let ran = 0;
    const runTool = async (): Promise<ToolOutcome> => {
      ran++;
      return { result: {} };
    };
    const result = await runAsk({ chat, ctx, history: [], message: "loop", think: "off", runTool });
    expect(ran).toBe(MAX_STEPS);
    expect(calls).toHaveLength(MAX_STEPS + 1);
    // The last round offers no tools.
    expect(calls.at(-1)!.tools).toEqual([]);
    expect(result.answer).toBe("I couldn't find an answer to that.");
  });

  it("ignores tools that don't exist", async () => {
    const { chat } = scripted([
      { content: "", toolCalls: [call("delete_everything")] },
      { content: "ok", toolCalls: [] },
    ]);
    let ran = 0;
    const runTool = async (): Promise<ToolOutcome> => {
      ran++;
      return { result: {} };
    };
    const result = await runAsk({ chat, ctx, history: [], message: "x", think: "off", runTool });
    expect(ran).toBe(0);
    expect(result.answer).toBe("ok");
  });

  it("returns suggested actions without carrying them out", async () => {
    const { chat } = scripted([
      { content: "", toolCalls: [call("suggest_action", { type: "watchLater", videoIds: [7] })] },
      { content: "Add it to Watch Later? Confirm below.", toolCalls: [] },
    ]);
    const runTool = async (): Promise<ToolOutcome> => ({
      result: { suggested: "watchLater" },
      action: { type: "watchLater", videos: [{ id: 7, title: "Poolside" }] },
    });
    const result = await runAsk({ chat, ctx, history: [], message: "save it", think: "off", runTool });
    expect(result.actions).toEqual([{ type: "watchLater", videos: [{ id: 7, title: "Poolside" }] }]);
  });

  it("folds earlier questions into the question, never earlier answers", async () => {
    const { chat, calls } = scripted([{ content: "fine", toolCalls: [] }]);
    await runAsk({
      chat,
      ctx,
      history: [
        { role: "user", text: "tell me about lana" },
        { role: "assistant", text: "Made-up Title (30 min)", shown: [{ id: 7, title: "Real Title" }] },
      ],
      message: "play the first one",
      think: "off",
      runTool: async () => ({ result: {} }),
    });
    // Only the system prompt and one question: an earlier answer sent back as
    // a turn teaches a small model to answer without its tools.
    expect(calls[0].messages.map((m) => m.role)).toEqual(["system", "user"]);
    const question = calls[0].messages[1].content;
    expect(question).toContain('The previous question: "tell me about lana"');
    expect(question).toContain("1. Real Title (id 7)");
    expect(question).not.toContain("Made-up Title");
    expect(question.endsWith("The question now: play the first one")).toBe(true);
  });

  it("sends an answer with made-up facts back once to look them up", async () => {
    const { chat, calls } = scripted([
      { content: "- **Lana's First Time** (45 min, 2017)", toolCalls: [] },
      { content: "", toolCalls: [{ function: { name: "find_videos", arguments: { performers: ["Lana"] } } }] },
      { content: "Here are two.", toolCalls: [] },
    ]);
    const runTool = async (): Promise<ToolOutcome> => ({ result: { videos: [] } });
    const result = await runAsk({ chat, ctx, history: [], message: "lana videos", think: "off", runTool });
    expect(calls).toHaveLength(3);
    expect(calls[1].messages.at(-1)!.content).toMatch(/without looking anything up/);
    expect(result.answer).toBe("Here are two.");
  });

  it("nudges only once, and not for answers without facts", async () => {
    const madeUp = { content: "**A** (30 min)", toolCalls: [] };
    const twice = scripted([madeUp, madeUp]);
    await runAsk({ chat: twice.chat, ctx, history: [], message: "x", think: "off", runTool: async () => ({ result: {} }) });
    expect(twice.calls).toHaveLength(2);

    const plain = scripted([{ content: "I can find videos and performers for you.", toolCalls: [] }]);
    await runAsk({ chat: plain.chat, ctx, history: [], message: "what can you do", think: "off", runTool: async () => ({ result: {} }) });
    expect(plain.calls).toHaveLength(1);
    expect(soundsLikeFacts("Active since 2010.")).toBe(true);
    expect(soundsLikeFacts('"Her" is Lana. 1. "The Night Shift"\n2. "In the Spa"')).toBe(true);
    expect(soundsLikeFacts('By "her" you mean Lana? I can look her up.')).toBe(false);
  });

  it("names performers found in the question, and makes the model look them up", async () => {
    const { chat, calls } = scripted([
      { content: "Little Caprice is a performer known for her style.", toolCalls: [] },
      { content: "", toolCalls: [call("about", { kind: "performer", id: 60 })] },
      { content: "She was born in 1988.", toolCalls: [] },
    ]);
    const mentioned = [{ id: 60, name: "Little Caprice" }];
    const result = await runAsk({
      chat, ctx, history: [], message: "who is little caprice", think: "off", mentioned,
      runTool: async () => ({ result: { performer: { birthdate: "1988-10-26" } } }),
    });
    expect(calls[0].messages[1].content).toContain("Little Caprice is a performer in the library (id 60)");
    // Prose with no titles or years, but about a named performer: sent back.
    expect(calls).toHaveLength(3);
    expect(result.answer).toBe("She was born in 1988.");
  });

  it("sends a first question as it is", () => {
    expect(withContext("riley?", [])).toBe("riley?");
  });

  it("thinks only when asked to, or for hard questions in auto", async () => {
    const run = async (think: "off" | "on" | "auto", message: string) => {
      const { chat, calls } = scripted([{ content: "x", toolCalls: [] }]);
      await runAsk({ chat, ctx, history: [], message, think, runTool: async () => ({ result: {} }) });
      return calls[0].think;
    };
    expect(await run("off", "make a collection")).toBe(false);
    expect(await run("on", "hi")).toBe(true);
    expect(await run("auto", "where is it")).toBe(false);
    expect(await run("auto", "put it in watch later")).toBe(true);
  });

  it("strips thinking a model wrote into its answer", async () => {
    const { chat } = scripted([{ content: "<think>hmm</think> Done.", toolCalls: [] }]);
    const result = await runAsk({ chat, ctx, history: [], message: "x", think: "off", runTool: async () => ({ result: {} }) });
    expect(result.answer).toBe("Done.");
  });
});

describe("rowsFor", () => {
  const seen = [
    { id: 1, title: "Poolside" },
    { id: 2, title: "Late Check-in" },
    { id: 3, title: "Morning After" },
  ];

  it("shows the videos the answer names, in the order named", () => {
    expect(rowsFor('Try "Morning After" or Poolside.', seen)).toEqual([3, 1]);
  });

  it("shows everything found when the answer names none", () => {
    expect(rowsFor("You have three.", seen)).toEqual([1, 2, 3]);
  });
});

describe("needsThought", () => {
  it("is true for actions and stacked conditions", () => {
    expect(needsThought("follow her")).toBe(true);
    expect(needsThought("under 20 minutes with someone I follow that I haven't finished")).toBe(true);
    expect(needsThought("where is poolside")).toBe(false);
  });
});
