// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { proofBody, type Proof } from "./profilesApi";
import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import { throwIfNotOk } from "./privacyLock";

/**
 * What the Mac app's preload script puts on the page (apps/desktop). Present
 * only there: it asks macOS for a fingerprint and, on success, signs the
 * server's challenge with a key the page never sees. Resolves null when the
 * prompt was cancelled or no finger matched.
 */
type DesktopBridge = {
  touchId(purpose: "register" | "privacy" | "vault" | "login", challenge: string): Promise<string | null>;
};

declare global {
  interface Window {
    arcDesktop?: DesktopBridge;
  }
}

/**
 * The Mac app uses native Touch ID instead of WebAuthn: an unsigned app gets
 * no platform passkeys from macOS (see server api/desktopUnlock.ts).
 */
const desktop = (): DesktopBridge | undefined => window.arcDesktop;

/** `profileId` is the profile that registered it; absent on a server without profiles. */
export type Passkey = { id: string; label: string; profileId?: number | null };

export async function fetchPasskeys(): Promise<Passkey[]> {
  const res = await fetch("/api/webauthn/credentials");
  if (!res.ok) throw new Error(`Failed to load passkeys: ${res.status}`);
  return ((await res.json()) as { credentials: Passkey[] }).credentials;
}

async function post(url: string, body?: unknown): Promise<unknown> {
  const res = await fetch(url, {
    method: "POST",
    // The header only goes with an actual body. Declaring JSON and sending
    // nothing makes Fastify reject the request as an empty JSON body — a 400
    // before the handler ever runs, which is what broke Touch ID setup: the
    // two "options" calls take no body at all.
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json().catch(() => null)) as { error?: string } | null;
  if (!res.ok) throw new Error(data?.error ?? `Request failed: ${res.status}`);
  return data;
}

/**
 * Registers this browser's built-in authenticator — Touch ID on a Mac.
 *
 * Two round trips by design: the server issues a challenge, the browser has
 * the authenticator sign it, and the server verifies that signature. The
 * fingerprint itself never leaves the laptop; it only unlocks the private key
 * the browser holds.
 */
export async function registerPasskey(
  label: string,
  /**
   * Required by the server: a passkey unlocks discreet mode and the vault on
   * its own, so enrolling one has to prove more than an open session.
   */
  proof: string | Proof | null,
): Promise<void> {
  const bridge = desktop();
  if (bridge) {
    const { challenge } = (await post("/api/webauthn/desktop/register/options", proofBody(proof))) as {
      challenge: string;
    };
    const signature = await bridge.touchId("register", challenge);
    if (!signature) throw new Error("Touch ID setup was cancelled.");
    await post("/api/webauthn/desktop/register", { signature, label: "This Mac (Touch ID)" });
    return;
  }
  const options = (await post("/api/webauthn/register/options", proofBody(proof))) as Parameters<
    typeof startRegistration
  >[0]["optionsJSON"];

  let response;
  try {
    response = await startRegistration({ optionsJSON: options });
  } catch (error) {
    // The server sends the existing credentials as `excludeCredentials`, and
    // the authenticator refuses to enrol twice. That's correct behaviour, but
    // "The authenticator was previously registered" reads like a fault.
    const isAuthenticatorError = error instanceof Error || error instanceof DOMException;
    if (isAuthenticatorError && error.name === "InvalidStateError") {
      throw new Error("This browser is already set up — it's in the list above.");
    }
    if (isAuthenticatorError) {
      throw new Error(`Touch ID setup failed (${error.name}): ${error.message}`, {
        cause: error,
      });
    }
    throw new Error("Touch ID setup failed with an unknown authenticator error.", {
      cause: error,
    });
  }

  await post("/api/webauthn/register", { response, label });
}

/** Resolves true when the fingerprint checked out; false when it was declined. */
export async function authenticatePasskey(purpose: "privacy" | "vault" = "privacy"): Promise<boolean> {
  const bridge = desktop();
  if (bridge) {
    const { challenge } = (await post("/api/webauthn/desktop/auth/options", { purpose })) as {
      challenge: string;
    };
    const signature = await bridge.touchId(purpose, challenge);
    if (!signature) return false;
    await post("/api/webauthn/desktop/auth", { signature, purpose });
    return true;
  }
  const options = (await post("/api/webauthn/auth/options", { purpose })) as Parameters<
    typeof startAuthentication
  >[0]["optionsJSON"];
  let response;
  try {
    response = await startAuthentication({ optionsJSON: options });
  } catch {
    // Cancelled the prompt, or no finger matched. Not an error worth showing
    // as one — the password field is still sitting there.
    return false;
  }
  await post("/api/webauthn/auth", { response, purpose });
  return true;
}

export async function unlockVaultWithPasskey(): Promise<void> {
  if (!desktop() && (!window.isSecureContext || !window.PublicKeyCredential)) {
    throw new Error("Passkey unlock needs a supported browser on localhost or HTTPS.");
  }
  if (!(await authenticatePasskey("vault"))) {
    throw new Error("Passkey unlock did not complete. Try again or use your PIN.");
  }
}

export async function loginWithPasskey(): Promise<void> {
  const bridge = desktop();
  if (bridge) {
    const { challenge } = (await post("/api/webauthn/desktop/login/options")) as { challenge: string };
    const signature = await bridge.touchId("login", challenge);
    if (!signature) throw new Error("Touch ID sign-in was cancelled.");
    await post("/api/webauthn/desktop/login", { signature });
    return;
  }
  if (!window.isSecureContext || !window.PublicKeyCredential) {
    throw new Error("Passkey sign-in needs a supported browser on localhost or HTTPS.");
  }
  const options = (await post("/api/webauthn/login/options")) as Parameters<
    typeof startAuthentication
  >[0]["optionsJSON"];
  let response;
  try {
    response = await startAuthentication({ optionsJSON: options });
  } catch (error) {
    const detail = error instanceof Error || error instanceof DOMException
      ? error.message
      : "Unknown authenticator error";
    throw new Error(`Passkey sign-in did not complete: ${detail}`, { cause: error });
  }
  await post("/api/webauthn/login", { response });
}

export async function deletePasskey(id: string): Promise<void> {
  const res = await fetch(`/api/webauthn/credentials/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  // Privacy-gated: removing the last passkey would otherwise switch the gate
  // off for every other destructive action.
  await throwIfNotOk(res, "Failed to remove");
}
