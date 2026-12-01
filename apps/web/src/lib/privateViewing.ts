// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

/**
 * Private viewing, as this page knows it. The server is what actually stops
 * recording (the session's flag, see PUT /api/auth/private-viewing); this
 * copy only keeps the page's own history — the recently viewed lists in
 * browser storage — from recording either.
 */
let privateViewing = false;

export function isPrivateViewing(): boolean {
  return privateViewing;
}

export function notePrivateViewing(on: boolean): void {
  privateViewing = on;
}

export async function setPrivateViewing(on: boolean): Promise<boolean> {
  const res = await fetch("/api/auth/private-viewing", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ on }),
  });
  if (!res.ok) throw new Error(`Could not change private viewing: ${res.status}`);
  const body = (await res.json()) as { privateViewing: boolean };
  notePrivateViewing(body.privateViewing);
  return body.privateViewing;
}
