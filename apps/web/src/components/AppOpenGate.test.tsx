// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchPrivacyStatus, lockPrivacy } from "@/lib/privacyApi";
import { logout } from "@/lib/authApi";
import { announceScreensaverLocking, readAutoLockPrefs, requestLockNow, saveAutoLockPrefs } from "@/lib/autoLock";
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

  it("covers the app on Escape twice, with the server told, until Escape twice again", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ notes: null, city: null }) }));
    await unlockedGate();
    esc();
    expect(screen.getByText("Private library")).toBeInTheDocument();
    esc();
    // The cover app (the focus timer, even with the disguise off), not a lock screen.
    expect(await screen.findByRole("timer")).toBeInTheDocument();
    expect(screen.queryByText("Private library")).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /unlock/i })).not.toBeInTheDocument();
    expect(document.title).toBe("Focus");
    expect(lockPrivacy).toHaveBeenCalled();

    // A tap on the icon, or one Escape, does nothing; Escape twice reveals.
    fireEvent.click(document.querySelector("header img")!);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    esc();
    act(() => vi.advanceTimersByTime(1000));
    esc();
    expect(screen.queryByRole("heading", { name: /unlock/i })).not.toBeInTheDocument();
    esc();
    vi.useRealTimers();
    expect(await screen.findByRole("heading", { name: "Unlock Arc Light" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Unlock" }));
    await screen.findByText("Private library");
    expect(document.title).toBe("Arc Light");
    vi.unstubAllGlobals();
  });

  it("covers the lock screen too on Escape twice", async () => {
    vi.mocked(fetchPrivacyStatus).mockResolvedValue({ hasPassword: true });
    vi.mocked(fetchPasskeys).mockResolvedValue([]);
    renderGate();
    await screen.findByRole("heading", { name: "Unlock Arc Light" });
    esc();
    esc();
    expect(await screen.findByRole("timer")).toBeInTheDocument();
    esc();
    esc();
    expect(await screen.findByRole("heading", { name: "Unlock Arc Light" })).toBeInTheDocument();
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
    // The sign-in screen it lands on opens under the cover.
    await waitFor(() => expect(sessionStorage.getItem("media-server:app-covered")).toBe("true"));
  });

  it("locks after the chosen time without activity", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    saveAutoLockPrefs({ idleMinutes: 1, lockWhenHidden: false, lockOnScreensaver: false });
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

  it("drops the unlock when a locking screensaver starts, and locks when it is woken", async () => {
    await unlockedGate();
    act(() => announceScreensaverLocking());
    // Still showing under the screensaver, but a reload would ask again.
    expect(screen.getByText("Private library")).toBeInTheDocument();
    expect(sessionStorage.length).toBe(0);
    expect(lockPrivacy).toHaveBeenCalled();
    act(() => requestLockNow());
    expect(await screen.findByRole("heading", { name: "Unlock Arc Light" })).toBeInTheDocument();
  });

  it("ignores the screensaver's lock when there is nothing to lock behind", async () => {
    vi.mocked(fetchPrivacyStatus).mockResolvedValue({ hasPassword: false });
    vi.mocked(fetchPasskeys).mockResolvedValue([]);
    renderGate();
    await screen.findByText("Private library");
    act(() => {
      announceScreensaverLocking();
      requestLockNow();
    });
    expect(screen.getByText("Private library")).toBeInTheDocument();
    expect(lockPrivacy).not.toHaveBeenCalled();
  });

  it("remembers lock-on-screensaver, off by default", () => {
    expect(readAutoLockPrefs().lockOnScreensaver).toBe(false);
    saveAutoLockPrefs({ idleMinutes: 0, lockWhenHidden: false, lockOnScreensaver: true });
    expect(readAutoLockPrefs().lockOnScreensaver).toBe(true);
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

describe("in the Mac app", () => {
  // The Mac app's bridge (desktop/src/preload.ts); nothing on it is needed here.
  const asMacApp = () => vi.stubGlobal("arcDesktop", {});
  const esc = () => fireEvent.keyDown(window, { key: "Escape" });
  /** Quitting and reopening the app: the session (and its unlock) is gone, local storage stays. */
  const quitAndReopen = (view: ReturnType<typeof renderGate>) => {
    view.unmount();
    sessionStorage.clear();
    return renderGate();
  };

  it("locks as Arc Light, not Focus, in Arc Light mode", async () => {
    asMacApp();
    vi.mocked(fetchPrivacyStatus).mockResolvedValue({ hasPassword: true });
    vi.mocked(fetchPasskeys).mockResolvedValue([]);
    renderGate();
    expect(await screen.findByRole("heading", { name: "Unlock Arc Light" })).toBeInTheDocument();
    expect(document.title).toBe("Arc Light");
    vi.unstubAllGlobals();
  });

  it("reopens in whichever mode it was left in", async () => {
    asMacApp();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ notes: null, city: null }) }));
    vi.mocked(fetchPrivacyStatus).mockResolvedValue({ hasPassword: true });
    vi.mocked(fetchPasskeys).mockResolvedValue([]);
    let view = renderGate();
    fireEvent.click(await screen.findByRole("button", { name: "Unlock" }));
    await screen.findByText("Private library");

    // Panic: Focus.
    esc();
    esc();
    expect(await screen.findByRole("timer")).toBeInTheDocument();
    view = quitAndReopen(view);
    expect(await screen.findByRole("timer")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /unlock/i })).not.toBeInTheDocument();
    expect(document.title).toBe("Focus");

    // Escape twice out of the timer: Arc Light, at its own lock screen.
    esc();
    esc();
    expect(await screen.findByRole("heading", { name: "Unlock Arc Light" })).toBeInTheDocument();
    view = quitAndReopen(view);
    expect(await screen.findByRole("heading", { name: "Unlock Arc Light" })).toBeInTheDocument();
    expect(screen.queryByRole("timer")).not.toBeInTheDocument();
    view.unmount();
    vi.unstubAllGlobals();
  });
});
