// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { pkey } from "@/lib/profileStorage";
import { BrandLogo } from "@/components/BrandLogo";
import { useCallback, useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2, Lock } from "lucide-react";
import { AuthBackdrop } from "./AuthBackdrop";
import { useOwnPasskeys } from "@/lib/profile";
import { fetchPrivacyStatus, lockPrivacy } from "@/lib/privacyApi";
import { logout } from "@/lib/authApi";
import {
  LOCK_NOW_EVENT,
  SCREENSAVER_LOCKING_EVENT,
  pauseEverything,
  useLockTriggers,
  usePanicKey,
} from "@/lib/autoLock";
import { PrivacyUnlockForm } from "./PrivacyUnlockForm";
import { qk } from "@/lib/queryKeys";
import { onDesktopPanic } from "@/lib/desktopBridge";
import { REAL, useRealTab } from "@/lib/disguise";
import { inMacApp, readScreenMode, setScreenMode } from "@/lib/screenMode";
import { CoverApp } from "./cover/CoverApp";

const UNLOCK_KEY = "media-server:app-open-unlocked";
/**
 * Set by the panic key in a browser: the cover app is up for this tab's
 * session, until Escape twice. The Mac app keeps it across quitting instead
 * (lib/screenMode.ts). A bare key, not a per-profile one: it has to hold
 * from signed in to signed out, where there is no profile.
 */
const COVERED_KEY = "media-server:app-covered";

function readCovered(): boolean {
  try {
    return window.sessionStorage.getItem(COVERED_KEY) === "true";
  } catch {
    return false;
  }
}

function writeCovered(on: boolean): void {
  try {
    if (on) window.sessionStorage.setItem(COVERED_KEY, "true");
    else window.sessionStorage.removeItem(COVERED_KEY);
  } catch {
    // Without storage the cover still holds until the tab reloads.
  }
}

function readUnlocked(): boolean {
  try {
    return window.sessionStorage.getItem(pkey(UNLOCK_KEY)) === "true";
  } catch {
    return false;
  }
}

export function clearAppOpenUnlock(): void {
  try {
    window.sessionStorage.removeItem(pkey(UNLOCK_KEY));
  } catch {
    // Storage may be disabled; the next app mount will ask again.
  }
}

/**
 * Whether the cover app is up, and the switch for it. Shared with the
 * sign-in screen (AuthGate.tsx), so the panic key works there too.
 *
 * The Mac app remembers Focus or Arc Light across quitting (lib/screenMode.ts);
 * a browser keeps the cover for the tab's session only.
 */
export function useCover(): { mac: boolean; covered: boolean; cover: (on: boolean) => void } {
  const mac = inMacApp();
  const [covered, setCovered] = useState(() => (mac ? readScreenMode() === "focus" : readCovered()));
  const cover = useCallback(
    (on: boolean) => {
      if (mac) setScreenMode(on ? "focus" : "arclight");
      else writeCovered(on);
      setCovered(on);
    },
    [mac],
  );
  return { mac, covered, cover };
}

export function AppOpenGate({ children }: { children: React.ReactNode }) {
  const { covered, cover } = useCover();
  const [unlocked, setUnlocked] = useState(readUnlocked);
  const privacy = useQuery({ queryKey: qk.privacy, queryFn: fetchPrivacyStatus });
  const passkeys = useOwnPasskeys();
  const guarded = Boolean(privacy.data?.hasPassword) || (passkeys.data?.length ?? 0) > 0;
  const showing = !guarded || unlocked;

  // The panic key and auto-lock both come down to this: stop playback, drop
  // the unlock here and on the server, and put the lock screen up. Without a
  // password or passkey there is nothing to lock behind, so the panic key
  // signs out instead.
  const lockNow = useCallback(
    (panic: boolean) => {
      pauseEverything();
      if (!guarded) {
        if (panic) {
          void logout()
            // Signed out, the sign-in screen opens under the cover.
            .then(() => cover(true))
            .catch(() => {})
            .finally(() => window.location.assign("/"));
        }
        return;
      }
      clearAppOpenUnlock();
      setUnlocked(false);
      // The panic key puts up the cover app, not a screen that says "Unlock":
      // what's on screen should be the disguise, not a door.
      if (panic) cover(true);
      void lockPrivacy();
    },
    [guarded, cover],
  );
  useLockTriggers({
    active: privacy.isSuccess && passkeys.isSuccess && showing,
    onPanic: () => lockNow(true),
    onIdle: () => lockNow(false),
  });
  // The Mac app's panic shortcut and its menu bar Panic button (desktop/
  // src/main.ts): the same as the panic key, from anywhere. The app hides
  // its windows itself. Already locked, it still stops playback.
  const settled = privacy.isSuccess && passkeys.isSuccess;
  useEffect(() => {
    if (!settled) return;
    return onDesktopPanic(() => {
      if (showing) lockNow(true);
      else {
        pauseEverything();
        cover(true);
      }
    });
  }, [settled, showing, lockNow, cover]);
  // At the lock screen too, the panic key puts the cover up.
  usePanicKey(settled && !showing && !covered, () => cover(true));
  // The screensaver, set to lock (lib/autoLock.ts): drop the unlock as it
  // starts, so a reload or the server already counts as locked, then put
  // the lock screen up when it is woken. Nothing to do without a password.
  useEffect(() => {
    if (!guarded) return;
    const onLocking = () => {
      clearAppOpenUnlock();
      void lockPrivacy();
    };
    const onLockNow = () => {
      pauseEverything();
      clearAppOpenUnlock();
      setUnlocked(false);
    };
    window.addEventListener(SCREENSAVER_LOCKING_EVENT, onLocking);
    window.addEventListener(LOCK_NOW_EVENT, onLockNow);
    return () => {
      window.removeEventListener(SCREENSAVER_LOCKING_EVENT, onLocking);
      window.removeEventListener(LOCK_NOW_EVENT, onLockNow);
    };
  }, [guarded]);
  // The tab is Arc Light's, lock screen included, unless the cover is up.
  useRealTab(settled && (showing || !covered));

  if (privacy.isPending || passkeys.isPending) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-background">
        <Loader2 className="size-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (privacy.isError || passkeys.isError) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-background px-4">
        <div className="w-full max-w-sm space-y-3 text-center">
          <h1 className="text-lg font-semibold">Couldn’t check app lock</h1>
          <p className="text-sm text-muted-foreground">
            The privacy settings couldn’t be loaded. Check the connection and try again.
          </p>
          <button
            type="button"
            onClick={() => {
              void privacy.refetch();
              void passkeys.refetch();
            }}
            className="rounded-md bg-secondary px-3 py-2 text-sm font-medium hover:bg-accent"
          >
            Try again
          </button>
        </div>
      </div>
    );
  }

  if (showing) return <>{children}</>;

  if (covered) {
    return (
      <CoverApp
        // Escape twice again: the password lock, never the library.
        onExit={() => cover(false)}
      />
    );
  }

  return (
    <div
      className={
        // Over the cinema backdrop it is a dark screen in either theme.
        "keep-dark text-foreground relative flex min-h-dvh items-center justify-center bg-background px-4 md:px-6"
      }
    >
      <AuthBackdrop />
      <div className="relative w-full max-w-sm animate-fade-in space-y-6 rounded-2xl border border-foreground/10 bg-foreground/[0.035] p-7 shadow-[0_30px_80px_-20px_rgb(0_0_0/0.8)] backdrop-blur-xl sm:p-8">
        <span
          aria-hidden
          className="absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-[#ff2d95]/70 to-transparent"
        />
        <BrandLogo size="md" />
        <div className="space-y-1">
          <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
            <Lock className="size-5 text-[#ff2d95]" />
            Unlock {REAL.name}
          </h1>
          <p className="text-sm text-muted-foreground">
            Use your fingerprint or password to open the app.
          </p>
        </div>
        <PrivacyUnlockForm
          onUnlocked={() => {
            try {
              window.sessionStorage.setItem(pkey(UNLOCK_KEY), "true");
            } catch {
              // Keep this mount usable even when browser storage is disabled.
            }
            setUnlocked(true);
          }}
        />
      </div>
    </div>
  );
}