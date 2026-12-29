// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AskMemorySettingsSection } from "./AskMemorySettingsSection";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** A small server that keeps the list. */
function serve(initial: string[], ask = true, max = 10) {
  let next = 1;
  let memories = initial.map((text) => ({ id: next++, text }));
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      if (url === "/api/ai/status") return Response.json({ ask, model: "m", saving: true });
      const id = Number(url.split("/")[4]);
      const text = init?.body ? (JSON.parse(String(init.body)) as { text: string }).text : "";
      if (method === "POST") memories.push({ id: next++, text });
      if (method === "PUT") memories = memories.map((m) => (m.id === id ? { id, text } : m));
      if (method === "DELETE") memories = id ? memories.filter((m) => m.id !== id) : [];
      return Response.json({ memories: [...memories], max });
    }),
  );
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <AskMemorySettingsSection />
    </QueryClientProvider>,
  );
}

it("adds, edits, deletes and clears", async () => {
  serve(["Hates POV"]);
  await screen.findByText("Hates POV");
  fireEvent.change(screen.getByLabelText("Something to remember"), { target: { value: "Likes redheads" } });
  fireEvent.click(screen.getByRole("button", { name: "Add" }));
  await screen.findByText("Likes redheads");

  fireEvent.click(screen.getByRole("button", { name: "Edit: Hates POV" }));
  fireEvent.change(screen.getByLabelText("Memory"), { target: { value: "Likes POV" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await screen.findByText("Likes POV");

  fireEvent.click(screen.getByRole("button", { name: "Delete: Likes POV" }));
  await waitFor(() => expect(screen.queryByText("Likes POV")).toBeNull());
});

it("asks before clearing everything", async () => {
  serve(["One", "Two"]);
  await screen.findByText("One");
  fireEvent.click(screen.getByRole("button", { name: "Clear all" }));
  expect(screen.getByText("One")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Clear all" }));
  await waitFor(() => expect(screen.queryByText("One")).toBeNull());
});

it("has no Add when full, and isn't there without Ask", async () => {
  serve(["One"], true, 1);
  await screen.findByText("One");
  expect(screen.queryByRole("button", { name: "Add" })).toBeNull();
  cleanup();
  serve([], false);
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(screen.queryByText("What Ask remembers")).toBeNull();
});
