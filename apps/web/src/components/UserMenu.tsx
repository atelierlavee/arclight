// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeftRight, Contrast, EyeOff, Flame, History, Lock, LogOut, Settings, TriangleAlert, VenetianMask, type LucideIcon } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { fetchAuthStatus, logout, type AuthStatus } from "@/lib/authApi";
import { useToast } from "@/lib/toast";
import { clearUserLocalData } from "@/lib/userData";
import { qk } from "@/lib/queryKeys";
import { useIsOwner, useProfile } from "@/lib/profile";
import { displayName as personName } from "@/lib/profilesApi";
import { ProfileAvatar } from "./ProfilePicker";
import { notePrivateViewing, setPrivateViewing } from "@/lib/privateViewing";
import { DISCREET_SHORTCUT, resolveTheme, useAppearance } from "@/lib/appearance";
import { cn } from "@/lib/utils";
import { useAppActions } from "./appActions";
import { useLibraryHealth } from "@/lib/navData";
import { isProgress, useProgress } from "@/lib/progressApi";


/**
 * Account avatar in the header, with a sign-out menu.
 *
 * Lives in the sticky header rather than the footer: on the homepage the
 * footer sits below every row, so anything there is effectively invisible.
 */
export function UserMenu() {
  const [open, setOpen] = useState(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const { data: auth } = useQuery({ queryKey: qk.authStatus, queryFn: fetchAuthStatus });
  const { profile, switchProfile } = useProfile();
  const isOwner = useIsOwner();
  const privateViewing = auth?.privateViewing === true;
  const { discreet, toggleDiscreet } = useAppActions();
  const { theme, set: setAppearance } = useAppearance();
  const light = resolveTheme(theme) === "light";
  // The page's own history (recently viewed) follows the server's flag.
  useEffect(() => notePrivateViewing(privateViewing), [privateViewing]);

  const togglePrivate = useMutation({
    mutationFn: () => setPrivateViewing(!privateViewing),
    onSuccess: (on) => {
      queryClient.setQueryData<AuthStatus>(qk.authStatus, (current) => (current ? { ...current, privateViewing: on } : current));
      toast({
        title: on ? "Private viewing on" : "Private viewing off",
        description: on
          ? "Nothing you watch is recorded until you turn it off or sign out."
          : "History, plays and stats are recorded again.",
      });
    },
    onError: (error) => toast({ title: "Could not change private viewing", description: error.message, variant: "error" }),
  });

  const switchTo = useMutation({
    mutationFn: switchProfile,
    onSuccess: () => setOpen(false),
    onError: (error) => toast({
      title: "Could not switch profile",
      description: error.message,
      variant: "error",
    }),
  });

  const signOut = useMutation({
    mutationFn: logout,
    onSuccess: async () => {
      // Keep the auth query's observers attached so AuthGate sees the logout.
      // Cancel requests first so a stale response cannot restore the session.
      await queryClient.cancelQueries();
      queryClient.removeQueries({
        predicate: (query) => query.queryKey[0] !== qk.authStatus[0],
      });
      // Before the auth change unmounts the app, so nothing still mounted
      // writes the queue back after it has been cleared.
      clearUserLocalData();
      // The disguise stays: signing out doesn't change what the app looks like.
      queryClient.setQueryData<AuthStatus>(qk.authStatus, (current) => ({
        needsSetup: false,
        user: null,
        ...(current?.tab ? { tab: current.tab } : {}),
      }));
      notePrivateViewing(false);
      setOpen(false);
    },
    onError: (error) => toast({
      title: "Could not sign out",
      description: error.message,
      variant: "error",
    }),
  });

  useEffect(() => {
    if (!open) return;

    function onPointerDown(event: PointerEvent) {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }

    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  if (!auth?.user) return null;

  const initial = auth.user.username.trim()[0]?.toUpperCase() ?? "?";
  const displayName = profile ? personName(profile) : auth.user.username;

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Account"
        title={privateViewing ? `${displayName} · private viewing` : displayName}
        className={
          privateViewing
            ? "relative flex size-7 items-center justify-center overflow-hidden rounded-full bg-secondary text-xs font-semibold ring-2 ring-sky-400 transition-colors hover:bg-accent hover:text-foreground"
            : "flex size-7 items-center justify-center overflow-hidden rounded-full bg-secondary text-xs font-semibold ring-1 ring-border transition-colors hover:bg-accent hover:text-foreground"
        }
      >
        {profile ? (
          <ProfileAvatar name={personName(profile)} color={profile.color} className="size-7 rounded-full text-xs" />
        ) : (
          initial
        )}
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 top-full z-50 mt-2 w-52 overflow-hidden rounded-md border border-border bg-card shadow-xl"
        >
          <div className="flex items-center gap-2.5 border-b border-border px-3 py-2.5">
            {profile ? (
              <ProfileAvatar name={personName(profile)} color={profile.color} className="size-8 rounded-full text-xs" />
            ) : (
              <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-secondary text-xs font-semibold">
                {initial}
              </div>
            )}
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{displayName}</p>
              <p className="truncate text-[11px] text-muted-foreground">
                {profile ? `Profile on ${auth.user.username}` : "Signed in"}
              </p>
            </div>
          </div>

          {/* Where you go: You (Sins) and Activity, its two pages. */}
          <div className="py-1">
            <Link
              to="/sins"
              role="menuitem"
              onClick={() => setOpen(false)}
              className="flex items-center gap-2 px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              activeProps={{ className: "text-foreground" }}
            >
              <Flame className="size-4" />
              You
              <RankLine />
            </Link>
            <Link
              to="/diary"
              role="menuitem"
              onClick={() => setOpen(false)}
              className="flex items-center gap-2 px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              activeProps={{ className: "text-foreground" }}
            >
              <History className="size-4" />
              Activity
            </Link>
            {isOwner && <HealthLine onOpen={() => setOpen(false)} />}
          </div>

          {/* Switches, side by side rather than a line each. */}
          <div className="grid grid-cols-3 gap-1.5 border-y border-border px-2 py-2">
            <MenuSwitch
              label="Discreet"
              title={`Discreet mode (${DISCREET_SHORTCUT})`}
              on={discreet}
              onClick={toggleDiscreet}
              icon={EyeOff}
            />
            <MenuSwitch
              label="Private"
              title="Private viewing: nothing you watch is recorded"
              on={privateViewing}
              onClick={() => togglePrivate.mutate()}
              disabled={togglePrivate.isPending}
              icon={VenetianMask}
            />
            <MenuSwitch
              label={light ? "Light" : "Dark"}
              title={light ? "Switch to dark" : "Switch to light"}
              on={false}
              onClick={() => setAppearance({ theme: light ? "dark" : "light" })}
              icon={Contrast}
            />
          </div>

          <div className="py-1">
            <Link
              to="/settings"
              role="menuitem"
              onClick={() => setOpen(false)}
              className="flex items-center gap-2 px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <Settings className="size-4" />
              Settings
            </Link>
          </div>

          <div className="border-t border-border py-1">
          {profile && (
            <button
              type="button"
              role="menuitem"
              onClick={() => switchTo.mutate()}
              disabled={switchTo.isPending}
              className="flex w-full items-center gap-2 px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
            >
              <ArrowLeftRight className="size-4" />
              Switch profile
            </button>
          )}

          <button
            type="button"
            role="menuitem"
            onClick={() => signOut.mutate()}
            disabled={signOut.isPending}
            className="flex w-full items-center gap-2 px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-destructive disabled:opacity-50"
          >
            <LogOut className="size-4" />
            Sign out
          </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** One of the menu's switches: an icon over a word, lit while it's on. */
function MenuSwitch({
  label,
  title,
  on,
  onClick,
  disabled = false,
  icon: Icon,
}: {
  label: string;
  title: string;
  on: boolean;
  onClick: () => void;
  disabled?: boolean;
  icon: LucideIcon;
}) {
  return (
    <button
      type="button"
      role="menuitemcheckbox"
      aria-checked={on}
      aria-label={title}
      title={title}
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "flex flex-col items-center gap-1 rounded-lg py-2 text-[11px] font-medium transition-colors disabled:opacity-50",
        on ? "bg-primary/15 text-primary" : "text-muted-foreground hover:bg-accent hover:text-foreground",
      )}
    >
      <Icon className="size-4" />
      {label}
    </button>
  );
}

/** Your rank and level, beside You (it used to be a badge in the top bar). */
function RankLine() {
  const { data } = useProgress();
  const { discreet } = useAppearance();
  if (!isProgress(data)) return null;
  const level = data.season.level;
  return (
    <span className="ml-auto truncate text-[11px] text-muted-foreground/80">
      {discreet ? `Level ${level}` : `${data.rank.name} · ${level}`}
    </span>
  );
}

/** Missing files or duplicates, when there are any. The owner's. */
function HealthLine({ onOpen }: { onOpen: () => void }) {
  const health = useLibraryHealth();
  if (health.issues === 0) return null;
  return (
    <Link
      {...health.link}
      role="menuitem"
      onClick={onOpen}
      title={health.missing ? `${health.label} — asks for the privacy password` : health.label}
      className="flex items-center gap-2 px-3 py-2 text-sm text-amber-500 transition-colors hover:bg-accent"
    >
      <TriangleAlert className="size-4" />
      {health.label}
      {health.missing && <Lock className="ml-auto size-3 text-muted-foreground/60" />}
    </Link>
  );
}
