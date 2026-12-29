// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { eq, sql } from "drizzle-orm";
import { resetDatabase, sessionCookie, signIn, signInOtherProfile, testAccount, testApp } from "../test/harness.js";
import { linkPerformer, makeItem, makeLibrary, makePerformer, makeStudio, makeTag } from "../test/fixtures.js";
import { db } from "../db/client.js";
import { aiChats, mediaItems, profiles } from "../db/schema.js";
import type { ChatReply } from "../ai/ollama.js";
import { pruneChats, recentTurns, saveExchange } from "../ai/ask/chats.js";
import { ageOn, runTool } from "../ai/ask/tools.js";
import { performersIn } from "../ai/ask/names.js";
import { closestMemory, memoryLines } from "../ai/ask/memories.js";
import { systemPrompt } from "../ai/ask/prompt.js";

/**
 * Ask's routes against the real database, with the chat model replaced by a
 * script: each test says what the "model" replies, round by round, and the
 * real tools run against the real routes in between.
 */
const model = vi.hoisted(() => ({
  ready: true,
  replies: [] as ChatReply[],
  calls: 0,
}));

vi.mock("../ai/ollama.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../ai/ollama.js")>();
  return {
    ...real,
    chatReady: async () => model.ready,
    chat: async () => {
      const reply = model.replies[Math.min(model.calls, model.replies.length - 1)] ?? { content: "", toolCalls: [] };
      model.calls++;
      return reply;
    },
  };
});

let app: FastifyInstance;
let cookie: string;
let libraryId: number;

beforeAll(async () => {
  app = await testApp();
});
beforeEach(async () => {
  await resetDatabase();
  cookie = await signIn();
  ({ libraryId } = await makeLibrary());
  model.ready = true;
  model.replies = [];
  model.calls = 0;
});

const call = (as: string, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: object) =>
  app.inject({ method, url, headers: { cookie: as }, ...(payload ? { payload } : {}) });

const tool = (name: string, args: Record<string, unknown> = {}) => ({ function: { name, arguments: args } });

/** The "model" asks for one tool, then answers. */
function script(toolName: string, args: Record<string, unknown>, answer: string) {
  model.replies = [
    { content: "", toolCalls: [tool(toolName, args)] },
    { content: answer, toolCalls: [] },
  ];
}

async function rileyLibrary() {
  const riley = await makePerformer("Riley Reid");
  const short = await makeItem(libraryId, { title: "Poolside", durationSeconds: 14 * 60 });
  const long = await makeItem(libraryId, { title: "Long Night", durationSeconds: 45 * 60 });
  const inbox = await makeItem(libraryId, { title: "Not Approved", durationSeconds: 10 * 60, triagedAt: null });
  for (const id of [short, long, inbox]) await linkPerformer(id, riley);
  return { riley, short, long, inbox };
}

describe("status", () => {
  it("offers Ask only when the model is ready", async () => {
    expect((await call(cookie, "GET", "/api/ai/status")).json()).toMatchObject({ ask: true, saving: true });
    model.ready = false;
    expect((await call(cookie, "GET", "/api/ai/status")).json()).toMatchObject({ ask: false });
  });
});

describe("asking", () => {
  it("is off when the model isn't ready", async () => {
    model.ready = false;
    const res = await call(cookie, "POST", "/api/ai/ask", { message: "hello" });
    expect(res.json()).toEqual({ enabled: false });
    expect(model.calls).toBe(0);
  });

  it("refuses an empty question", async () => {
    expect((await call(cookie, "POST", "/api/ai/ask", { message: "  " })).statusCode).toBe(400);
  });

  it("matches a misspelt name, filters through the browse route, and shows only visible videos", async () => {
    const { short, long, inbox } = await rileyLibrary();
    script("find_videos", { performers: ["riley"], maxMinutes: 20 }, "One under 20 minutes: Poolside.");
    const res = await call(cookie, "POST", "/api/ai/ask", { message: "riley under 20 min" });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    const ids = body.message.items.map((i: { id: number }) => i.id);
    expect(ids).toEqual([short]);
    expect(ids).not.toContain(long);
    expect(ids).not.toContain(inbox);
    expect(body.message.items[0]).toMatchObject({ title: "Poolside", performers: [{ name: "Riley Reid" }] });
  });

  it("says a name doesn't exist instead of answering with the whole library", async () => {
    await rileyLibrary();
    script("find_videos", { performers: ["Nobody Atall Xyz"] }, "There's no performer by that name.");
    const body = (await call(cookie, "POST", "/api/ai/ask", { message: "nobody" })).json();
    expect(body.message.items).toEqual([]);
  });

  it("returns a checked action for the client to confirm, and changes nothing itself", async () => {
    const { short } = await rileyLibrary();
    script("suggest_action", { type: "watchLater", videoIds: [short] }, "Add Poolside to Watch Later?");
    const body = (await call(cookie, "POST", "/api/ai/ask", { message: "save poolside" })).json();
    expect(body.message.actions).toEqual([
      { type: "watchLater", videos: [{ id: short, title: "Poolside" }], outcome: null },
    ]);
    const list = (await call(cookie, "GET", "/api/media-items?watchLater=true")).json();
    expect(list.items).toEqual([]);
  });

  it("won't suggest an action on a video this profile can't see", async () => {
    const { inbox } = await rileyLibrary();
    script("suggest_action", { type: "watchLater", videoIds: [inbox] }, "Done?");
    const body = (await call(cookie, "POST", "/api/ai/ask", { message: "save it" })).json();
    expect(body.message.actions).toEqual([]);
  });

  it("builds a smart collection rule from plain conditions", async () => {
    await makeStudio("Vixen");
    await makeTag("Glamour");
    script(
      "suggest_action",
      { type: "createSmartCollection", name: "Vixen best", studio: "vixen", tags: ["glamour"], minRating: 4 },
      "Create it?",
    );
    const body = (await call(cookie, "POST", "/api/ai/ask", { message: "make a collection" })).json();
    expect(body.message.actions[0]).toMatchObject({
      type: "createSmartCollection",
      name: "Vixen best",
      summary: ["tagged Glamour", "from Vixen", "rated 4★ or more"],
    });
  });

  it("drops a smart collection the rule format can't express", async () => {
    await rileyLibrary();
    script("suggest_action", { type: "createSmartCollection", name: "Riley", performer: "Riley Reid" }, "Create it?");
    const body = (await call(cookie, "POST", "/api/ai/ask", { message: "riley collection" })).json();
    expect(body.message.actions).toEqual([]);
  });

  it("suggests tonight's mood by name, and leaves it to the user to confirm", async () => {
    script("suggest_action", { type: "setMood", mood: "something slow" }, "Switch to Slow & sensual?");
    const body = (await call(cookie, "POST", "/api/ai/ask", { message: "I'm in the mood for something slow" })).json();
    expect(body.message.actions).toEqual([
      { type: "setMood", mood: { id: expect.any(Number), name: "Slow & sensual" }, outcome: null },
    ]);
    expect((await call(cookie, "GET", "/api/taste/moods")).json().active).toBeNull();

    model.calls = 0;
    script("suggest_action", { type: "setMood", mood: "any mood" }, "Back to any mood?");
    const any = (await call(cookie, "POST", "/api/ai/ask", { message: "any mood" })).json();
    expect(any.message.actions).toEqual([{ type: "setMood", mood: null, outcome: null }]);

    model.calls = 0;
    script("suggest_action", { type: "setMood", mood: "Underwater" }, "Hm.");
    expect((await call(cookie, "POST", "/api/ai/ask", { message: "underwater mood" })).json().message.actions).toEqual([]);
  });

  it("doesn't let another profile suggest collection changes", async () => {
    await makeStudio("Vixen");
    const guest = await signInOtherProfile();
    script("suggest_action", { type: "createSmartCollection", name: "V", studio: "Vixen" }, "Create it?");
    const body = (await call(guest.cookie, "POST", "/api/ai/ask", { message: "collection" })).json();
    expect(body.message.actions).toEqual([]);
  });

  it("gives the file's location to the owner only", async () => {
    const { short } = await rileyLibrary();
    await db.execute(sql`
      insert into media_files (media_item_id, path, size_bytes, mtime)
      values (${short}, '/videos/riley/poolside.mp4', 1, now())
    `);
    const { ownerProfileId } = await testAccount();
    const guest = await signInOtherProfile();
    const find = (as: { cookie: string; profileId: number; isOwner: boolean }) =>
      runTool({ app, ...as, today: "2026-12-21" }, "find_videos", { performers: ["Riley Reid"], maxMinutes: 20 });

    const asOwner = await find({ cookie, profileId: ownerProfileId, isOwner: true });
    expect(asOwner.videos).toEqual([expect.objectContaining({ id: short, file: "/videos/riley/poolside.mp4" })]);
    const asGuest = await find({ cookie: guest.cookie, profileId: guest.profileId, isOwner: false });
    expect(asGuest.videos?.[0]).not.toHaveProperty("file");
  });
});

describe("performers in a question", () => {
  it("finds whole names as the library spells them, longest first", async () => {
    const caprice = await makePerformer("Little Caprice");
    await makePerformer("Riley");
    await makePerformer("Riley Reid");
    await makePerformer("Ana");
    expect(await performersIn("tell me about LITTLE caprice?")).toEqual([{ id: caprice, name: "Little Caprice" }]);
    expect((await performersIn("riley reid videos")).map((p) => p.name)).toEqual(["Riley Reid"]);
    expect(await performersIn("banana split")).toEqual([]);
  });

  it("finds names with punctuation and accents", async () => {
    const aj = await makePerformer("A.J. Applegate");
    const mj = await makePerformer("Mary-Jane O'Hara");
    const zoe = await makePerformer("Zoë Élodie");
    expect(await performersIn("videos with a j applegate")).toEqual([{ id: aj, name: "A.J. Applegate" }]);
    expect(await performersIn("tell me about mary jane o'hara")).toEqual([{ id: mj, name: "Mary-Jane O'Hara" }]);
    expect(await performersIn("who is ZOË ÉLODIE?")).toEqual([{ id: zoe, name: "Zoë Élodie" }]);
  });

  it("sends kind=video with a performer's exact name to the performer", async () => {
    const id = await makePerformer("Little Caprice");
    const { ownerProfileId } = await testAccount();
    const ctx = { app, cookie, profileId: ownerProfileId, isOwner: true, today: "2026-12-22" };
    const out = await runTool(ctx, "about", { kind: "video", name: "little caprice" });
    expect(out.link).toBe(`/performer/${id}`);
  });

  it("works out ages", () => {
    expect(ageOn("1988-10-26", "2026-12-22")).toBe(38);
    expect(ageOn("1988-12-23", "2026-12-22")).toBe(37);
    expect(ageOn(null, "2026-12-22")).toBeNull();
  });
});

describe("saved chats", () => {
  it("saves the exchange, continues it, and lists it for this profile only", async () => {
    await rileyLibrary();
    script("find_videos", { performers: ["Riley Reid"] }, "Two with Riley Reid.");
    const first = (await call(cookie, "POST", "/api/ai/ask", { message: "anything with riley?" })).json();
    expect(first.chatId).toEqual(expect.any(Number));

    model.calls = 0;
    model.replies = [{ content: "Still two.", toolCalls: [] }];
    const second = (await call(cookie, "POST", "/api/ai/ask", { chatId: first.chatId, message: "and now?" })).json();
    expect(second.chatId).toBe(first.chatId);

    const list = (await call(cookie, "GET", "/api/ai/chats")).json().chats;
    expect(list).toHaveLength(1);
    expect(list[0].title).toBe("anything with riley?");

    const thread = (await call(cookie, "GET", `/api/ai/chats/${first.chatId}`)).json();
    expect(thread.messages.map((m: { role: string }) => m.role)).toEqual(["user", "assistant", "user", "assistant"]);
    expect(thread.messages[1].items.length).toBeGreaterThan(0);

    const guest = await signInOtherProfile();
    expect((await call(guest.cookie, "GET", "/api/ai/chats")).json().chats).toEqual([]);
    expect((await call(guest.cookie, "GET", `/api/ai/chats/${first.chatId}`)).statusCode).toBe(404);
    expect((await call(guest.cookie, "PATCH", `/api/ai/chats/${first.chatId}`, { title: "x" })).statusCode).toBe(404);
    expect((await call(guest.cookie, "DELETE", `/api/ai/chats/${first.chatId}`)).statusCode).toBe(404);
    expect(
      (await call(guest.cookie, "POST", "/api/ai/ask", { chatId: first.chatId, message: "hijack" })).statusCode,
    ).toBe(404);
  });

  it("drops a video from a reopened answer once it's no longer visible", async () => {
    const { short } = await rileyLibrary();
    script("find_videos", { performers: ["Riley Reid"], maxMinutes: 20 }, "Poolside.");
    const { chatId } = (await call(cookie, "POST", "/api/ai/ask", { message: "riley short" })).json();
    await db.update(mediaItems).set({ triagedAt: null }).where(eq(mediaItems.id, short));
    const thread = (await call(cookie, "GET", `/api/ai/chats/${chatId}`)).json();
    expect(thread.messages[1].items).toEqual([]);
  });

  it("never names a video to the model once it's no longer visible", async () => {
    const { short } = await rileyLibrary();
    const { ownerProfileId } = await testAccount();
    const { chatId } = await saveExchange(ownerProfileId, null, "riley short", {
      text: "Poolside.",
      itemIds: [short],
      actions: [],
      link: null,
    });
    const shown = async () => (await recentTurns(ownerProfileId, chatId)).find((t) => t.role === "assistant")?.shown;
    expect(await shown()).toEqual([{ id: short, title: "Poolside" }]);
    await db.update(mediaItems).set({ triagedAt: null }).where(eq(mediaItems.id, short));
    expect(await shown()).toBeUndefined();
  });

  it("saves nothing under private viewing", async () => {
    script("find_videos", {}, "Nothing.");
    await call(cookie, "PUT", "/api/auth/private-viewing", { on: true });
    const body = (await call(cookie, "POST", "/api/ai/ask", { message: "secret" })).json();
    expect(body.chatId).toBeNull();
    expect(body.message.text).toBe("Nothing.");
    expect((await call(cookie, "GET", "/api/ai/chats")).json().chats).toEqual([]);
    expect((await call(cookie, "GET", "/api/ai/status")).json().saving).toBe(false);
  });

  it("renames, records an action's outcome, and deletes", async () => {
    const { short } = await rileyLibrary();
    script("suggest_action", { type: "queue", videoIds: [short] }, "Queue it?");
    const { chatId, message } = (await call(cookie, "POST", "/api/ai/ask", { message: "queue poolside" })).json();

    expect((await call(cookie, "PATCH", `/api/ai/chats/${chatId}`, { title: "Queueing" })).statusCode).toBe(200);
    const outcome = await call(cookie, "PUT", `/api/ai/chats/${chatId}/actions`, {
      messageId: message.id,
      index: 0,
      outcome: "confirmed",
    });
    expect(outcome.statusCode).toBe(200);
    const thread = (await call(cookie, "GET", `/api/ai/chats/${chatId}`)).json();
    expect(thread.chat.title).toBe("Queueing");
    expect(thread.messages[1].actions[0].outcome).toBe("confirmed");

    expect((await call(cookie, "DELETE", `/api/ai/chats/${chatId}`)).statusCode).toBe(200);
    expect((await call(cookie, "GET", "/api/ai/chats")).json().chats).toEqual([]);
  });

  it("deletes all of this profile's chats, and leaves another's", async () => {
    model.replies = [{ content: "hi", toolCalls: [] }];
    await call(cookie, "POST", "/api/ai/ask", { message: "one" });
    const guest = await signInOtherProfile();
    await call(guest.cookie, "POST", "/api/ai/ask", { message: "theirs" });
    await call(cookie, "DELETE", "/api/ai/chats");
    expect((await call(cookie, "GET", "/api/ai/chats")).json().chats).toEqual([]);
    expect((await call(guest.cookie, "GET", "/api/ai/chats")).json().chats).toHaveLength(1);
  });

  it("is cleared with the activity log", async () => {
    model.replies = [{ content: "hi", toolCalls: [] }];
    await call(cookie, "POST", "/api/ai/ask", { message: "one" });
    expect((await call(cookie, "DELETE", "/api/activity")).statusCode).toBe(200);
    expect((await call(cookie, "GET", "/api/ai/chats")).json().chats).toEqual([]);
  });

  it("prunes chats older than the profile's choice, and keeps them with 'until deleted'", async () => {
    model.replies = [{ content: "hi", toolCalls: [] }];
    const { chatId } = (await call(cookie, "POST", "/api/ai/ask", { message: "old" })).json();
    const fresh = (await call(cookie, "POST", "/api/ai/ask", { message: "new" })).json().chatId;
    await db.update(aiChats).set({ updatedAt: new Date(Date.now() - 31 * 864e5) }).where(eq(aiChats.id, chatId));

    expect((await call(cookie, "PUT", "/api/ai/settings", { keepChatsDays: 0 })).statusCode).toBe(200);
    await pruneChats();
    expect((await call(cookie, "GET", "/api/ai/chats")).json().chats).toHaveLength(2);

    await call(cookie, "PUT", "/api/ai/settings", { keepChatsDays: 30 });
    await pruneChats();
    const left = (await call(cookie, "GET", "/api/ai/chats")).json().chats.map((c: { id: number }) => c.id);
    expect(left).toEqual([fresh]);
  });

  it("only accepts the offered retention choices", async () => {
    expect((await call(cookie, "GET", "/api/ai/settings")).json()).toEqual({ keepChatsDays: 30 });
    expect((await call(cookie, "PUT", "/api/ai/settings", { keepChatsDays: 12 })).statusCode).toBe(400);
    expect((await call(cookie, "PUT", "/api/ai/settings", { keepChatsDays: 7 })).json()).toEqual({ keepChatsDays: 7 });
  });
});

describe("the decoy", () => {
  it("gets no Ask, can't ask, and has no chats", async () => {
    const { userId } = await testAccount();
    const [decoy] = await db.insert(profiles).values({ userId, name: "tester", isDecoy: true }).returning();
    const decoyCookie = await sessionCookie(userId, decoy.id);
    model.replies = [{ content: "should never be asked", toolCalls: [] }];

    expect((await call(decoyCookie, "GET", "/api/ai/status")).json()).toEqual({ ask: false, model: null, saving: false, visual: false });
    expect((await call(decoyCookie, "POST", "/api/ai/ask", { message: "hi" })).statusCode).toBe(404);
    expect((await call(decoyCookie, "GET", "/api/ai/chats")).statusCode).toBe(404);
    expect(model.calls).toBe(0);
  });
});

describe("what Ask remembers", () => {
  const add = (text: string, as = cookie) => call(as, "POST", "/api/ai/memories", { text });
  const list = async (as = cookie): Promise<{ id: number; text: string }[]> =>
    (await call(as, "GET", "/api/ai/memories")).json().memories;

  it("adds, edits, deletes and clears", async () => {
    const saved = await add("  Hates\n POV  ");
    expect(saved.statusCode).toBe(201);
    const { id } = saved.json();
    expect(await list()).toEqual([{ id, text: "Hates POV" }]);
    expect((await call(cookie, "PUT", `/api/ai/memories/${id}`, { text: "Likes POV" })).statusCode).toBe(200);
    expect((await list())[0].text).toBe("Likes POV");
    expect((await call(cookie, "DELETE", `/api/ai/memories/${id}`)).statusCode).toBe(200);
    expect((await call(cookie, "DELETE", `/api/ai/memories/${id}`)).statusCode).toBe(404);
    await add("One");
    await add("Two");
    await call(cookie, "DELETE", "/api/ai/memories");
    expect(await list()).toEqual([]);
  });

  it("refuses empty, long and repeated lines, and an eleventh", async () => {
    expect((await add("  ")).statusCode).toBe(400);
    expect((await add("x".repeat(121))).statusCode).toBe(400);
    // Sent together: the limit holds even when they race.
    const all = await Promise.all(Array.from({ length: 12 }, (_, i) => add(`Line ${i}`)));
    expect(all.filter((r) => r.statusCode === 201)).toHaveLength(10);
    const lines = await list();
    expect(lines).toHaveLength(10);
    expect((await call(cookie, "PUT", `/api/ai/memories/${lines[0].id}`, { text: lines[1].text.toUpperCase() })).statusCode).toBe(409);
  });

  it("belongs to one profile", async () => {
    const { id } = (await add("Hates POV")).json();
    const { cookie: other } = await signInOtherProfile();
    expect(await list(other)).toEqual([]);
    expect((await call(other, "PUT", `/api/ai/memories/${id}`, { text: "Mine" })).statusCode).toBe(404);
    expect((await call(other, "DELETE", `/api/ai/memories/${id}`)).statusCode).toBe(404);
    expect(await list()).toHaveLength(1);
  });

  it("suggests remembering and forgetting, and changes nothing itself", async () => {
    script("suggest_action", { type: "remember", text: "Doesn't like long intros" }, "Save it?");
    let res = await call(cookie, "POST", "/api/ai/ask", { message: "remember I don't like long intros" });
    expect(res.json().message.actions).toEqual([{ type: "remember", text: "Doesn't like long intros", outcome: null }]);
    expect(await list()).toEqual([]);

    const { id } = (await add("Hates POV")).json();
    model.calls = 0;
    script("suggest_action", { type: "forget", text: "I hate pov" }, "Forget it?");
    res = await call(cookie, "POST", "/api/ai/ask", { message: "forget that I hate POV" });
    expect(res.json().message.actions).toEqual([{ type: "forget", id, text: "Hates POV", outcome: null }]);
    expect(await list()).toHaveLength(1);
  });

  it("only matches a memory that shares a real word", () => {
    const memories = [{ id: 1, text: "Hates POV" }, { id: 2, text: "My favourite is Riley" }];
    expect(closestMemory("that I like the POV", memories)?.id).toBe(1);
    expect(closestMemory("my favourite", memories)?.id).toBe(2);
    expect(closestMemory("that I like it", memories)).toBeNull();
  });

  it("goes into the prompt with a named muse's id, and leaves the prompt alone when empty", async () => {
    const { riley } = await rileyLibrary();
    await add("My favourite is Riley Reid");
    const { ownerProfileId: profileId } = await testAccount();
    const lines = await memoryLines(profileId);
    expect(lines).toEqual([`My favourite is Riley Reid (Riley Reid is performer id ${riley})`]);
    expect(systemPrompt("2026-12-29", true, lines)).toContain(lines[0]);
    expect(systemPrompt("2026-12-29", true, [])).not.toContain("About the user");
  });
});
