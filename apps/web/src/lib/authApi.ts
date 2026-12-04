// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { proofBody, type CurrentProfile, type Proof } from "./profilesApi";
import type { TabLook } from "./disguise";

export type AuthUser = { id: number; username: string };
/**
 * `profile` is the session's selected profile, or null for "nobody picked
 * yet". Absent altogether on a server without profiles: the app then runs
 * single-user, as the owner.
 */
export type AuthStatus = {
  needsSetup: boolean;
  user: AuthUser | null;
  profile?: CurrentProfile | null;
  /** Which ways back in "Forgot password?" can offer. Absent on an older server. */
  recovery?: { authenticator: boolean };
  /** Nothing watched on this session is recorded while set. */
  privateViewing?: boolean;
  /** Show the cover app instead of the library (a decoy session). */
  cover?: boolean;
  /** The account's disguise (lib/disguise.ts); absent when there is none. */
  tab?: TabLook;
};

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok) throw new Error(data?.error ?? `Request failed: ${res.status}`);
  return data as T;
}

/**
 * Thrown when the server is refusing this device outright.
 *
 * Distinct from any other failure because the answer is different: nothing is
 * broken and signing in will not help — the switch is off, and it can only be
 * turned back on from the machine the server runs on.
 */
export class LanBlockedError extends Error {
  constructor() {
    super("Local network access is turned off for this server.");
    this.name = "LanBlockedError";
  }
}

export async function fetchAuthStatus(): Promise<AuthStatus> {
  const res = await fetch("/api/auth/status");
  if (res.status === 403) {
    const body = (await res.json().catch(() => null)) as { code?: string } | null;
    if (body?.code === "lan_disabled") throw new LanBlockedError();
  }
  if (!res.ok) throw new Error(`Failed to load auth status: ${res.status}`);
  return res.json();
}

export function login(username: string, password: string) {
  return postJson<{ user: AuthUser }>("/api/auth/login", { username, password });
}

export function setupAccount(username: string, password: string) {
  return postJson<{ user: AuthUser }>("/api/auth/setup", { username, password });
}

export async function updateUsername(
  username: string,
  /** Proof it's you; null after Touch ID, which the server remembers. */
  proof: Proof | null = null,
): Promise<{ user: AuthUser }> {
  const res = await fetch("/api/auth/account", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, ...proofBody(proof) }),
  });
  const data = (await res.json().catch(() => null)) as { user?: AuthUser; error?: string } | null;
  if (!res.ok) throw new Error(data?.error ?? `Request failed: ${res.status}`);
  return data as { user: AuthUser };
}

export function changePassword(currentPassword: string, newPassword: string) {
  return postJson<{ ok: true }>("/api/auth/password", { currentPassword, newPassword });
}

export async function logout(): Promise<void> {
  const res = await fetch("/api/auth/logout", { method: "POST" });
  if (!res.ok) throw new Error(`Failed to sign out: ${res.status}`);
}

// ---------------------------------------------------------------------------
// Forgot password, and the authenticator app that can answer it.
// ---------------------------------------------------------------------------

/** Has the server write a one-time reset code to its log and backups folder. */
export function requestServerResetCode() {
  return postJson<{ ok: true }>("/api/auth/recover/code", {});
}

/** Resets the password with a code, and signs in with the new one. */
export function recoverPassword(method: "authenticator" | "server", code: string, newPassword: string) {
  return postJson<{ user: AuthUser }>("/api/auth/recover", { method, code, newPassword });
}

export async function fetchAuthenticator(): Promise<{ enabled: boolean }> {
  const res = await fetch("/api/auth/totp");
  if (!res.ok) throw new Error(`Request failed: ${res.status}`);
  return res.json();
}

export function startAuthenticatorSetup(accountPassword: string) {
  return postJson<{ secret: string; uri: string }>("/api/auth/totp/setup", { accountPassword });
}

export function confirmAuthenticator(code: string) {
  return postJson<{ enabled: true }>("/api/auth/totp/enable", { code });
}

export function turnOffAuthenticator(accountPassword: string) {
  return postJson<{ enabled: false }>("/api/auth/totp/disable", { accountPassword });
}

// ---------------------------------------------------------------------------
// Decoy password: a second password that opens an empty-looking library.
// ---------------------------------------------------------------------------

async function sendJson<T>(method: "PUT" | "DELETE", url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok) throw new Error(data?.error ?? `Request failed: ${res.status}`);
  return data as T;
}

export async function fetchDecoyPassword(): Promise<{ enabled: boolean }> {
  const res = await fetch("/api/auth/decoy");
  if (!res.ok) throw new Error(`Request failed: ${res.status}`);
  return res.json();
}

export function setDecoyPassword(password: string, accountPassword: string) {
  return sendJson<{ enabled: true }>("PUT", "/api/auth/decoy", { password, accountPassword });
}

export function removeDecoyPassword(accountPassword: string) {
  return sendJson<{ enabled: false }>("DELETE", "/api/auth/decoy", { accountPassword });
}
