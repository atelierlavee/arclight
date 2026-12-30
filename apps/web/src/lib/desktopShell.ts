// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useRef, useSyncExternalStore } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useAppActions } from "@/components/appActions";
import { useToast } from "./toast";
import { blurLength, useAppearance } from "./appearance";
import { fetchAuthStatus, type AuthStatus } from "./authApi";
import {
  CLOSED,
  desktop,
  hasCompanion,
  isAppPath,
  onDesktopCommand,
  onDesktopNavigate,
  reportShellState,
  type ShellState,
} from "./desktopBridge";
import { onDisguiseChange, readDisguise, REAL } from "./disguise";
import { onScreenModeChange, readScreenMode } from "./screenMode";
import { pinsChangedEvent, readPins } from "./pinned";
import { setPrivateViewing } from "./privateViewing";
import { useIsOwner } from "./profile";
import { useQueue } from "./queue";
import { qk } from "./queryKeys";
import { useMinutesLeft } from "./sessionTimer";

/** Pinned performers, as the panel shows them; re-read when pins change. */
function subscribePins(onChange: () => void): () => void {
  window.addEventListener(pinsChangedEvent(), onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(pinsChangedEvent(), onChange);
    window.removeEventListener("storage", onChange);
  };
}
let pinsCache: { raw: string; pins: { id: number; name: string }[] } = { raw: "", pins: [] };
function readPerformerPins(): { id: number; name: string }[] {
  const all = readPins();
  const raw = JSON.stringify(all);
  if (raw !== pinsCache.raw) {
    pinsCache = {
      raw,
      pins: all.flatMap((pin) => (pin.type === "performer" ? [{ id: pin.performerId, name: pin.label }] : [])).slice(0, 12),
    };
  }
  return pinsCache.pins;
}

async function fetchNewDrops(): Promise<{ newCount: number; newestAt: string | null }> {
  const res = await fetch("/api/following/summary");
  if (!res.ok) throw new Error(`Request failed: ${res.status}`);
  return res.json();
}

/**
 * The main window's half of the menu bar companion (Mac app only).
 *
 * Called from the app's frame (components/AppShell.tsx), which only mounts
 * once the library is on screen: signed in, a profile picked, unlocked, and
 * not the decoy. So "mounted" is "open". It reports open while mounted and
 * closed as it unmounts (locking, signing out, the panic cover). The panel
 * (pages/CompanionPage.tsx) shows nothing until it hears open.
 *
 * It also follows the panel's links: the Mac app shows this window and
 * sends the path here.
 */
export function useDesktopShell(): void {
  const enabled = hasCompanion();
  const { discreet, discreetText, discreetBlurPercent } = useAppearance();
  // Same key as the notification bell, so the two share one request.
  const { data } = useQuery({
    queryKey: qk.followingSummary,
    queryFn: fetchNewDrops,
    enabled,
    staleTime: 5 * 60 * 1000,
    // The menu bar count should catch up without the window being used.
    refetchInterval: enabled ? 5 * 60 * 1000 : false,
  });
  const newDrops = data?.newCount ?? 0;
  const newestDropAt = data?.newestAt ?? null;
  const isOwner = useIsOwner();
  // The auth status AuthGate already holds; read here for private viewing.
  const { data: auth } = useQuery({ queryKey: qk.authStatus, queryFn: fetchAuthStatus, enabled });
  const privateViewing = auth?.privateViewing === true;
  const pins = useSyncExternalStore(subscribePins, readPerformerPins, () => []);
  const minutesLeft = useMinutesLeft();

  const current = useRef<ShellState>(CLOSED);
  current.current = {
    open: true,
    discreet,
    discreetText,
    discreetBlur: blurLength(discreetBlurPercent),
    newDrops,
    newestDropAt,
    isOwner,
    privateViewing,
    pins,
    minutesLeft,
  };
  useEffect(() => {
    if (!enabled) return;
    reportShellState(current.current);
  }, [enabled, discreet, discreetText, discreetBlurPercent, newDrops, newestDropAt, isOwner, privateViewing, pins, minutesLeft]);

  // The panel's buttons that act on the whole app. The player's own
  // (play, skip, fire, next, volume) are MediaPlayer's: lib/desktopNowPlaying.ts.
  const actions = useAppActions();
  const queue = useQueue();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const handlers = useRef({ actions, queue, queryClient, toast, privateViewing });
  handlers.current = { actions, queue, queryClient, toast, privateViewing };
  useEffect(() => {
    if (!enabled) return;
    return onDesktopCommand((command) => {
      const { actions, queue, queryClient, toast, privateViewing } = handlers.current;
      switch (command.type) {
        case "discreet":
          // Off goes through the password check, in this window.
          actions.toggleDiscreet();
          break;
        case "scan":
          actions.scan();
          break;
        case "queue-add":
          queue.add(command.item);
          toast({ title: "Added to the queue", description: command.item.title, variant: "success" });
          break;
        case "private-viewing":
          void setPrivateViewing(!privateViewing)
            .then((on) =>
              queryClient.setQueryData<AuthStatus>(qk.authStatus, (status) =>
                status ? { ...status, privateViewing: on } : status,
              ),
            )
            .catch(() => toast({ title: "Could not change private viewing", variant: "error" }));
          break;
      }
    });
  }, [enabled]);

  // Each time the panel drops down it asks again, so a report lost or
  // cleared on the way never leaves it stuck on "unlock".
  useEffect(() => {
    if (!enabled) return;
    return desktop()?.onPing?.(() => reportShellState(current.current));
  }, [enabled]);

  // Closed on the way out, in its own effect so a change above never sends
  // a closed report between two open ones.
  useEffect(() => {
    if (!enabled) return;
    return () => reportShellState(CLOSED);
  }, [enabled]);

  const router = useRouter();
  useEffect(() => {
    if (!enabled) return;
    return onDesktopNavigate((path) => {
      if (isAppPath(path)) router.history.push(path);
    });
  }, [enabled, router]);
}

/**
 * Tells the Mac app the disguise now and on every change, so its menu bar
 * icon goes plain and its tooltip takes the disguise's name. From start-up
 * (main.tsx), not the frame: it holds behind the lock screen too.
 */
export function installDesktopLook(): void {
  const bridge = desktop();
  if (!bridge?.reportLook) return;
  // In Arc Light mode (lib/screenMode.ts) the app is itself: the Dock and
  // menu bar show Arc Light, even at its lock screen. In Focus mode they
  // wear the disguise.
  const send = () => {
    const disguise = readDisguise();
    if (readScreenMode() === "arclight") bridge.reportLook?.({ disguised: false, name: REAL.name });
    else bridge.reportLook?.({ disguised: disguise.id !== "none", name: disguise.name });
  };
  send();
  onDisguiseChange(send);
  onScreenModeChange(send);
}
