// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { contextBridge, ipcRenderer } from "electron";

/**
 * All the library's page gets from the app: native Touch ID. The page hands
 * over the server's challenge and gets back a signature, or null; the key
 * that signs it stays in the main process. Used by apps/web
 * src/lib/webauthnApi.ts instead of WebAuthn.
 */
contextBridge.exposeInMainWorld("arcDesktop", {
  touchId: (purpose: string, challenge: string): Promise<string | null> =>
    ipcRenderer.invoke("touch-id", purpose, challenge),
});
