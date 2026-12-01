// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchPrivacyStatus, lockPrivacy } from "@/lib/privacyApi";
import { logout } from "@/lib/authApi";
import { saveAutoLockPrefs } from "@/lib/autoLock";
import { fetchPasskeys } from "@/lib/webauthnApi";
import { AppOpenGate } from "./AppOpenGate";

vi.mock("@/lib/privacyApi", () => ({ fetchPrivacyStatus: vi.fn(), lockPrivacy: vi.fn() }));
vi.mock("@/lib/authApi", () => ({ logout: vi.fn() }));
vi.mock("@/lib/webauthnApi", () => ({ fetchPasskeys: vi.fn() }));
vi.mock("./PrivacyUnlockForm", () => ({
  PrivacyUnlockForm: ({ onUnlocked }: { onUnlocked: () => void }) => (
    <button type="button" onClick={onUnlocked}>Unlock</button>
  ),
}));

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  localStorage.clear();
  vi.useRealTimers();
  vi.resetAllMocks();
  document.title = "";
});

function renderGate() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  const view = render(
    <QueryClientProvider client={client}>
      <AppOpenGate><p>Private library</p></AppOpenGate>
    </QueryClientProvider>,
  );
  return { ...view, client };
}

describe("app-open privacy gate", () => {
  it("requires an unlock and keeps it across a remount in this tab", async () => {
    vi.mocked(fetchPrivacyStatus).mockResolvedValue({ hasPassword: true });
    vi.mocked(fetchPasskeys).mockResolvedValue([]);

    const first = renderGate();
    await screen.findByRole("heading", { name: "Unlock Arc Light" });
    expect(screen.queryByText("Private library")).not.toBeInTheDocument();

    await userEvent.setup().click(screen.getByRole("button", { name: "Unlock" }));
    expect(await screen.findByText("Private library")).toBeInTheDocument();
    first.unmount();

    const second = renderGate();
    expect(await screen.findByText("Private library")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Unlock Arc Light" })).not.toBeInTheDocument();
    second.client.clear();
  });

  it("requires no unlock when no privacy credential is configured", async () => {
    vi.mocked(fetchPrivacyStatus).mockResolvedValue({ hasPassword: false });
    vi.mocked(fetchPasskeys).mockResolvedValue([]);

    renderGate();
    expect(await screen.findByText("Private library")).toBeInTheDocument();
  });

  it("requires a new unlock when the tab session has no saved marker", async () => {
    vi.mocked(fetchPrivacyStatus).mockResolvedValue({ hasPassword: true });
    vi.mocked(fetchPasskeys).mockResolvedValue([]);

    renderGate();
    await screen.findByRole("heading", { name: "Unlock Arc Light" });
  });
});

describe("panic key and auto-lock", () => {
  async function unlockedGate() {
    vi.mocked(fetchPrivacyStatus).mockResolvedValue({ hasPassword: true });
    vi.mocked(fetchPasskeys).mockResolvedValue([]);
    renderGate();
    fireEvent.click(await screen.findByRole("button", { name: "Unlock" }));
    await screen.findByText("Private library");
  }
  const esc = () => fireEvent.keyDown(window, { key: "Escape" });

  it("locks on Escape twice, with a neutral tab and the server told", async () => {
    await unlockedGate();
    document.title = "Main Event · Arc Light";
    esc();
    expect(screen.getByText("Private library")).toBeInTheDocument();
    esc();
    expect(await screen.findByRole("heading", { name: "Unlock Arc Light" })).toBeInTheDocument();
    expect(screen.queryByText("Private library")).not.toBeInTheDocument();
    expect(document.title).toBe("Notes");
    expect(lockPrivacy).toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Unlock" }));
    await screen.findByText("Private library");
    expect(document.title).toBe("Main Event · Arc Light");
  });

  it("signs out on the panic key when there is nothing to lock behind", async () => {
    vi.mocked(fetchPrivacyStatus).mockResolvedValue({ hasPassword: false });
    vi.mocked(fetchPasskeys).mockResolvedValue([]);
    vi.mocked(logout).mockResolvedValue();
    renderGate();
    await screen.findByText("Private library");
    esc();
    esc();
    await waitFor(() => expect(logout).toHaveBeenCalled());
  });

  it("locks after the chosen time without activity", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    saveAutoLockPrefs({ idleMinutes: 1, lockWhenHidden: false });
    await unlockedGate();
    await act(async () => {
      vi.advanceTimersByTime(30_000);
    });
    expect(screen.getByText("Private library")).toBeInTheDocument();
    await act(async () => {
      vi.advanceTimersByTime(40_000);
    });
    expect(await screen.findByRole("heading", { name: "Unlock Arc Light" })).toBeInTheDocument();
  });

  it("stays unlocked while auto-lock is off", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await unlockedGate();
    await act(async () => {
      vi.advanceTimersByTime(60 * 60_000);
    });
    expect(screen.getByText("Private library")).toBeInTheDocument();
  });
});
