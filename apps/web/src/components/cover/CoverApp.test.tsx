// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { qk } from "@/lib/queryKeys";
import { ToastProvider } from "@/lib/toast";
import { AuthGate } from "../AuthGate";

vi.mock("@/lib/webauthnApi", () => ({ fetchPasskeys: vi.fn(), loginWithPasskey: vi.fn() }));

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

/** Signed in, on the decoy (`cover`) or not. */
function renderSignedIn(cover: boolean) {
  const fetchSpy = vi.fn(async (_url: string, _init?: RequestInit) => ({
    ok: true,
    json: async () => ({}),
  }));
  vi.stubGlobal("fetch", fetchSpy);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(qk.authStatus, {
    needsSetup: false,
    user: { id: 1, username: "tester" },
    profile: { id: 2, name: "Sam", color: "#6366f1", isOwner: true, hasPin: false },
    ...(cover ? { cover: true } : {}),
  });
  client.setQueryData(qk.privacy, { hasPassword: false });
  client.setQueryData(qk.passkeys, []);
  render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <AuthGate>
          <p>Private library</p>
        </AuthGate>
      </ToastProvider>
    </QueryClientProvider>,
  );
  return { fetchSpy };
}

describe("the decoy's cover app", () => {
  it("opens the focus timer the disguise claims to be, and never the library", async () => {
    const { fetchSpy } = renderSignedIn(true);
    expect(await screen.findByRole("timer")).toHaveTextContent("25:00");
    expect(screen.queryByText("Private library")).not.toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("counts down, pauses, and moves on to a break when skipped", async () => {
    renderSignedIn(true);
    const user = userEvent.setup();
    await screen.findByRole("timer");
    await user.click(screen.getByRole("button", { name: "Start" }));
    expect(screen.getByRole("button", { name: "Pause" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Pause" }));
    await user.click(screen.getByRole("button", { name: "Skip to next" }));
    expect(screen.getByRole("tab", { name: "Break" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("timer")).toHaveTextContent("05:00");
  });

  it("keeps the task in this browser", async () => {
    renderSignedIn(true);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("What are you working on?"), "Quarterly report");
    expect(JSON.parse(localStorage.getItem("focus-timer")!).task).toBe("Quarterly report");
  });

  it("has no account menu: Escape twice signs out to the sign-in screen", async () => {
    renderSignedIn(true);
    const user = userEvent.setup();
    await screen.findByRole("timer");
    expect(screen.queryByRole("button", { name: "Account" })).not.toBeInTheDocument();
    expect(document.title).toBe("Focus");
    await user.keyboard("{Escape}{Escape}");
    expect(await screen.findByLabelText("Password")).toBeInTheDocument();
    expect(document.title).toBe("Arc Light");
  });

  it("never shows to a real session", async () => {
    renderSignedIn(false);
    expect(await screen.findByText("Private library")).toBeInTheDocument();
    expect(document.title).toBe("Arc Light");
  });
});
