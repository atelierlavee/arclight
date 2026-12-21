// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import type { ChatFn, ChatReply } from "../ollama.js";
import { MAX_STEPS, needsThought, rowsFor, runAsk } from "./agent.js";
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

  it("sends earlier turns before the question, after the system prompt", async () => {
    const { chat, calls } = scripted([{ content: "fine", toolCalls: [] }]);
    await runAsk({
      chat,
      ctx,
      history: [
        { role: "user", text: "first" },
        { role: "assistant", text: "answer" },
      ],
      message: "second",
      think: "off",
      runTool: async () => ({ result: {} }),
    });
    expect(calls[0].messages.map((m) => m.role)).toEqual(["system", "user", "assistant", "user"]);
    expect(calls[0].messages.at(-1)!.content).toBe("second");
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
