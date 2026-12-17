// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("setup", {
  chooseFolder: (): Promise<string | null> => ipcRenderer.invoke("setup:choose-folder"),
  chooseBackup: (): Promise<string | null> => ipcRenderer.invoke("setup:choose-backup"),
  finish: (result: unknown): Promise<void> => ipcRenderer.invoke("setup:finish", result),
});
