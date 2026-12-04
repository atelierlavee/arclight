// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { disguiseFor, syncDisguise, type DisguiseId } from "@/lib/disguise";
import { qk } from "@/lib/queryKeys";
import { ToastProvider } from "@/lib/toast";
import { AuthGate } from "../AuthGate";

vi.mock("@/lib/webauthnApi", () => ({ fetchPasskeys: vi.fn(), loginWithPasskey: vi.fn() }));

afterEach(() => {
  cleanup();
  syncDisguise(disguiseFor("none"));
  localStorage.clear();
  vi.unstubAllGlobals();
});

/** Signed in, on the decoy (`cover`) or not, on an account with this disguise. */
function renderSignedIn(disguise: DisguiseId, cover: boolean) {
  const fetchSpy = vi.fn(async (url: string, _init?: RequestInit) => ({
    ok: true,
    json: async () => (url === "/api/cover" ? { notes: null, city: null } : {}),
  }));
  vi.stubGlobal("fetch", fetchSpy);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(qk.authStatus, {
    needsSetup: false,
    user: { id: 1, username: "tester" },
    profile: { id: 2, name: "Sam", color: "#6366f1", isOwner: true, hasPin: false },
    ...(cover ? { cover: true } : {}),
    ...(disguise !== "none" ? { tab: { kind: disguise } } : {}),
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
  it("opens the app the disguise claims to be, and never the library", async () => {
    const { fetchSpy } = renderSignedIn("calculator", true);
    expect(await screen.findByText("Calculator")).toBeInTheDocument();
    expect(screen.queryByText("Private library")).not.toBeInTheDocument();
    expect(fetchSpy.mock.calls.map(([url]) => url).filter((url) => url !== "/api/cover")).toEqual([]);
  });

  it("does real arithmetic", async () => {
    renderSignedIn("calculator", true);
    const user = userEvent.setup();
    await screen.findByText("Calculator");
    for (const key of ["1", "2", "×", "3", "="]) await user.click(screen.getByRole("button", { name: key }));
    expect(screen.getByRole("status")).toHaveTextContent("36");
  });

  it("keeps notes typed into it on the server", async () => {
    const { fetchSpy } = renderSignedIn("notes", true);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "New note" }));
    await user.type(screen.getByLabelText("Title"), "Dentist");
    await waitFor(() => {
      const put = fetchSpy.mock.calls.find(([url, init]) => url === "/api/cover" && init?.method === "PUT");
      expect(String(put?.[1]?.body)).toContain("Dentist");
    });
  });

  it("is a notebook when no disguise is chosen, not an empty library", async () => {
    renderSignedIn("none", true);
    expect(await screen.findByText("Groceries")).toBeInTheDocument();
    expect(screen.queryByText("Private library")).not.toBeInTheDocument();
  });

  it("signs out to the sign-in screen, still disguised", async () => {
    renderSignedIn("notes", true);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Account" }));
    await user.click(screen.getByRole("button", { name: "Sign out" }));
    expect(await screen.findByLabelText("Password")).toBeInTheDocument();
    expect(document.title).toBe("Notes");
  });

  it("never shows to a real session", async () => {
    renderSignedIn("notes", false);
    expect(await screen.findByText("Private library")).toBeInTheDocument();
  });
});
