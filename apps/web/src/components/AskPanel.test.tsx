// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const navigate = vi.hoisted(() => vi.fn());
const queueAdd = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => navigate }));
vi.mock("@/lib/queue", () => ({ useQueue: () => ({ add: queueAdd }) }));
vi.mock("@/lib/toast", () => ({ useToast: () => ({ toast }) }));
vi.mock("./searchRows", () => ({
  ItemRowContent: ({ item }: { item: { title: string } }) => <span>{item.title}</span>,
}));

import { AskPanel, withBold } from "./AskPanel";
import { EMPTY_THREAD, type AskThread } from "@/lib/aiApi";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  navigate.mockReset();
  queueAdd.mockReset();
  toast.mockReset();
});

const ANSWER = {
  chatId: 5,
  message: {
    id: 11,
    role: "assistant",
    text: "One under 20 minutes: Poolside.",
    items: [{ id: 7, title: "Poolside", description: null, thumbnailFile: null, thumbnailPositionX: 50, thumbnailPositionY: 50, thumbnailScale: 1, releaseDate: null, performers: [] }],
    actions: [{ type: "watchLater", videos: [{ id: 7, title: "Poolside" }], outcome: null }],
    link: "/wanted",
  },
};

/** The server: answers /api/ai/ask, records every other call. */
function stubServer() {
  const calls: { url: string; method: string; body?: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url === "/api/ai/ask") return Response.json(ANSWER);
      return Response.json({ ok: true });
    }),
  );
  return calls;
}

function Harness({ saving = true }: { saving?: boolean }) {
  const [thread, setThread] = useState<AskThread>(EMPTY_THREAD);
  return <AskPanel thread={thread} setThread={setThread} saving={saving} onClose={() => undefined} />;
}

function renderPanel(saving?: boolean) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <Harness saving={saving} />
    </QueryClientProvider>,
  );
}

async function askSomething() {
  fireEvent.change(screen.getByRole("textbox", { name: "Ask" }), { target: { value: "riley under 20" } });
  fireEvent.keyDown(screen.getByRole("textbox", { name: "Ask" }), { key: "Enter" });
  await screen.findByText("One under 20 minutes: Poolside.");
}

describe("AskPanel", () => {
  it("sends on Enter and shows the answer, its rows and its page link", async () => {
    const calls = stubServer();
    renderPanel();
    await askSomething();
    expect(calls[0]).toMatchObject({ url: "/api/ai/ask", method: "POST", body: { chatId: null, message: "riley under 20" } });
    expect(screen.getByText("riley under 20")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Poolside" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Open Wanted/ })).toBeInTheDocument();
  });

  it("sends a follow-up in the same chat", async () => {
    const calls = stubServer();
    renderPanel();
    await askSomething();
    fireEvent.change(screen.getByRole("textbox", { name: "Ask" }), { target: { value: "and longer?" } });
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Ask" }), { key: "Enter" });
    await waitFor(() => expect(calls.filter((c) => c.url === "/api/ai/ask")).toHaveLength(2));
    expect(calls.filter((c) => c.url === "/api/ai/ask")[1].body).toEqual({ chatId: 5, message: "and longer?" });
  });

  it("does nothing until Confirm, then saves to Watch Later and remembers it", async () => {
    const calls = stubServer();
    renderPanel();
    await askSomething();
    expect(calls.some((c) => c.url.includes("watch-later"))).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await screen.findByText("Done");
    expect(calls).toContainEqual({ url: "/api/media-items/7/watch-later", method: "PUT", body: { watchLater: true } });
    expect(calls).toContainEqual({
      url: "/api/ai/chats/5/actions",
      method: "PUT",
      body: { messageId: 11, index: 0, outcome: "confirmed" },
    });
  });

  it("cancels without changing anything", async () => {
    const calls = stubServer();
    renderPanel();
    await askSomething();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await screen.findByText("Cancelled");
    expect(calls.some((c) => c.url.includes("watch-later"))).toBe(false);
  });

  it("says so under private viewing", () => {
    stubServer();
    renderPanel(false);
    expect(screen.getByText(/this chat isn't saved/)).toBeInTheDocument();
  });
});

it("shows the model's **bold** titles as bold text, not asterisks", () => {
  render(<p>{withBold("1. **Time for myself** (21 min)")}</p>);
  expect(screen.getByText("Time for myself").tagName).toBe("STRONG");
  expect(screen.queryByText(/\*\*/)).toBeNull();
});

describe("remembering", () => {
  const withAction = (action: object) => {
    const calls: { url: string; method: string; body?: unknown }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined });
        if (url === "/api/ai/ask") return Response.json({ ...ANSWER, message: { ...ANSWER.message, actions: [action] } });
        return Response.json({ ok: true });
      }),
    );
    return calls;
  };

  it("saves a memory only on Save", async () => {
    const calls = withAction({ type: "remember", text: "Hates POV", outcome: null });
    renderPanel();
    await askSomething();
    expect(screen.getByText("Remember: Hates POV")).toBeTruthy();
    expect(calls.some((c) => c.url.startsWith("/api/ai/memories"))).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(calls).toContainEqual({ url: "/api/ai/memories", method: "POST", body: { text: "Hates POV" } }),
    );
  });

  it("forgets only on Forget, and Cancel changes nothing", async () => {
    const calls = withAction({ type: "forget", id: 3, text: "Hates POV", outcome: null });
    renderPanel();
    await askSomething();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(calls.some((c) => c.url.startsWith("/api/ai/memories"))).toBe(false);
    cleanup();
    renderPanel();
    await askSomething();
    fireEvent.click(screen.getByRole("button", { name: "Forget" }));
    await waitFor(() => expect(calls).toContainEqual({ url: "/api/ai/memories/3", method: "DELETE", body: undefined }));
  });
});
