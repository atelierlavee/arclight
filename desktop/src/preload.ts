// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";

/** Subscribes to a message from the main process; returns the unsubscribe. */
function listen<T extends unknown[]>(channel: string, callback: (...args: T) => void): () => void {
  const handler = (_event: IpcRendererEvent, ...args: unknown[]) => callback(...(args as T));
  ipcRenderer.on(channel, handler);
  return () => {
    ipcRenderer.removeListener(channel, handler);
  };
}

/**
 * What the library's pages get from the app (typed in apps/web
 * src/lib/desktopBridge.ts). Both the main window and the menu bar panel
 * load this; main.ts checks which window sent each message and ignores the
 * rest.
 *
 * - touchId: native Touch ID. The page hands over the server's challenge and
 *   gets back a signature, or null; the key that signs it stays in the main
 *   process. Used instead of WebAuthn (apps/web src/lib/webauthnApi.ts).
 * - The menu bar companion: the main window reports what it shows and takes
 *   navigate and panic orders; the panel reads the report, opens pages in
 *   the main window and panics.
 * - shell:sleep: the Mac is going to sleep or its screen is locking; the
 *   main window pauses, and locks if "Lock when I switch away" is on.
 */
contextBridge.exposeInMainWorld("arcDesktop", {
  touchId: (purpose: string, challenge: string): Promise<string | null> =>
    ipcRenderer.invoke("touch-id", purpose, challenge),

  // Main window.
  reportState: (state: unknown) => ipcRenderer.send("shell:report", state),
  reportLook: (look: unknown) => ipcRenderer.send("shell:look", look),
  onNavigate: (callback: (path: string) => void) => listen("companion:navigate", callback),
  onPanic: (callback: () => void) => listen("companion:panic", callback),
  onPing: (callback: () => void) => listen("shell:ping", callback),
  reportNowPlaying: (state: unknown) => ipcRenderer.send("shell:now-playing", state),
  onCommand: (callback: (command: unknown) => void) => listen("companion:command", callback),
  onSleep: (callback: () => void) => listen("shell:sleep", callback),

  // Menu bar panel.
  shellState: (): Promise<unknown> => ipcRenderer.invoke("shell:state"),
  onShellState: (callback: (state: unknown) => void) => listen("shell:state", callback),
  nowPlaying: (): Promise<unknown> => ipcRenderer.invoke("shell:now-playing"),
  onNowPlaying: (callback: (state: unknown) => void) => listen("shell:now-playing", callback),
  onFocusSearch: (callback: () => void) => listen("companion:focus-search", callback),
  openInMain: (path: string) => ipcRenderer.send("companion:open", path),
  showMain: () => ipcRenderer.send("companion:show-main"),
  command: (command: unknown) => ipcRenderer.send("companion:command", command),
  panic: () => ipcRenderer.send("companion:panic"),
});
