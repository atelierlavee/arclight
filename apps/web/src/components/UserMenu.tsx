// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeftRight, BarChart3, Check, EyeOff, Flame, FolderTree, Lock, LogOut, Settings, Trophy } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { fetchAuthStatus, logout, type AuthStatus } from "@/lib/authApi";
import { useToast } from "@/lib/toast";
import { clearUserLocalData } from "@/lib/userData";
import { qk } from "@/lib/queryKeys";
import { useIsOwner, useProfile } from "@/lib/profile";
import { displayName as personName } from "@/lib/profilesApi";
import { ProfileAvatar } from "./ProfilePicker";
import { notePrivateViewing, setPrivateViewing } from "@/lib/privateViewing";

const YOU_LINKS = [
  { to: "/stats", label: "Your stats", icon: BarChart3 },
  { to: "/diary", label: "Sin Journal", icon: Flame },
  { to: "/tiers", label: "Tier list", icon: Trophy },
] as const;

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
            ? "relative flex size-9 items-center justify-center overflow-hidden rounded-full bg-secondary text-sm font-semibold ring-2 ring-sky-400 transition-colors hover:bg-accent hover:text-foreground"
            : "flex size-9 items-center justify-center overflow-hidden rounded-full bg-secondary text-sm font-semibold ring-1 ring-border transition-colors hover:bg-accent hover:text-foreground"
        }
      >
        {profile ? (
          <ProfileAvatar name={personName(profile)} color={profile.color} className="size-9 rounded-full text-sm" />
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

          {/* Your own corner — stats, Sin Journal and tier list — lives here
              rather than in the top bar. */}
          <div className="border-b border-border py-1">
            {YOU_LINKS.map(({ to, label, icon: Icon }) => (
              <Link
                key={to}
                to={to}
                role="menuitem"
                onClick={() => setOpen(false)}
                className="flex items-center gap-2 px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                activeProps={{ className: "text-foreground" }}
              >
                <Icon className="size-4" />
                {label}
              </Link>
            ))}
          </div>

          {/* Out of the sidebar: places you go now and then, not every visit. */}
          {isOwner && (
            <Link
              to="/folders"
              role="menuitem"
              onClick={() => setOpen(false)}
              className="flex items-center gap-2 px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <FolderTree className="size-4" />
              Folders on disk
            </Link>
          )}
          <Link
            to="/vault"
            role="menuitem"
            onClick={() => setOpen(false)}
            className="flex items-center gap-2 px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <Lock className="size-4" />
            Vault
          </Link>
          <Link
            to="/settings"
            role="menuitem"
            onClick={() => setOpen(false)}
            className="flex items-center gap-2 px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <Settings className="size-4" />
            Settings
          </Link>

          <button
            type="button"
            role="menuitemcheckbox"
            aria-checked={privateViewing}
            onClick={() => togglePrivate.mutate()}
            disabled={togglePrivate.isPending}
            className="flex w-full items-center gap-2 px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
          >
            <EyeOff className={privateViewing ? "size-4 text-sky-400" : "size-4"} />
            Private viewing
            {privateViewing && <Check className="ml-auto size-4 text-sky-400" />}
          </button>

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
      )}
    </div>
  );
}
