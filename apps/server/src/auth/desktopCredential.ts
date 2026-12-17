// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

/**
 * Marks a webauthn_credentials row as the Mac app's Touch ID rather than a
 * WebAuthn passkey (see api/desktopUnlock.ts). Its own module so the WebAuthn
 * routes can import it without importing the desktop routes.
 */
export const DESKTOP_ID_PREFIX = "desktop:";
