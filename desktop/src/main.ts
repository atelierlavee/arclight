// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  shell,
  systemPreferences,
  Tray,
  type MenuItemConstructorOptions,
} from "electron";
import { spawn, type ChildProcess } from "node:child_process";
import { createHmac } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { dataPaths, isDev, useDataFolder } from "./paths";
import { freePort, startPostgres, type Postgres } from "./postgres";
import { recentLog, startServer, waitForServer, type RunningServer } from "./server";
import { loadSettings, saveSettings, type Settings } from "./settings";

useDataFolder();

// Two copies would start two Postgres servers on the same data folder.
if (!app.requestSingleInstanceLock()) app.exit(0);

const DEV_ORIGIN = "http://localhost:5173";

let settings: Settings;
let postgres: Postgres | null = null;
let server: RunningServer | null = null;
let serverPort = 0;
let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;

const log = (line: string) => console.log(line);

/** The address the window shows: Vite in dev, the server otherwise. */
const pageOrigin = () => (isDev ? DEV_ORIGIN : `http://localhost:${serverPort}`);

// --- first-run setup -------------------------------------------------------

type SetupResult = {
  mediaFolder: string;
  stashdbApiKey?: string;
  tpdbApiKey?: string;
  backupFile?: string;
};

function runSetup(): Promise<SetupResult> {
  return new Promise((resolve) => {
    const win = new BrowserWindow({
      width: 640,
      height: 720,
      resizable: false,
      title: "Set up Arc Light",
      webPreferences: { preload: path.join(__dirname, "setupPreload.js"), sandbox: true },
    });
    let done = false;
    ipcMain.handle("setup:choose-folder", async () => {
      const result = await dialog.showOpenDialog(win, {
        title: "Choose your library folder",
        properties: ["openDirectory"],
      });
      return result.canceled ? null : result.filePaths[0];
    });
    ipcMain.handle("setup:choose-backup", async () => {
      const result = await dialog.showOpenDialog(win, {
        title: "Choose an Arc Light backup",
        properties: ["openFile"],
        filters: [{ name: "Arc Light backup", extensions: ["gz"] }],
      });
      return result.canceled ? null : result.filePaths[0];
    });
    ipcMain.handleOnce("setup:finish", (_event, result: SetupResult) => {
      done = true;
      ipcMain.removeHandler("setup:choose-folder");
      ipcMain.removeHandler("setup:choose-backup");
      win.close();
      resolve(result);
    });
    win.on("closed", () => {
      if (!done) app.exit(0);
    });
    void win.loadFile(path.join(__dirname, "setup.html"));
  });
}

/**
 * Puts a backup where the server's restore looks for it, under a name its
 * restore accepts (server backup/create.ts BACKUP_NAME_PATTERN).
 */
function stageBackup(file: string): string {
  const folder = settings.backupFolder ?? dataPaths().backups;
  mkdirSync(folder, { recursive: true });
  const original = path.basename(file);
  const name = /^media-server-[0-9TZ.-]+\.tar\.gz$/.test(original)
    ? original
    : `media-server-${new Date().toISOString().replace(/:/g, "-")}.tar.gz`;
  copyFileSync(file, path.join(folder, name));
  return name;
}

// --- starting and stopping -------------------------------------------------

async function startServices(): Promise<void> {
  if (!postgres) postgres = await startPostgres(settings.dbPassword, log);
  // Dev keeps 3000: Vite's proxy points there (apps/web/vite.config.ts).
  serverPort = await freePort(isDev ? 3000 : settings.port);
  if (!isDev && serverPort !== settings.port) {
    settings.port = serverPort;
    saveSettings(settings);
  }
  const started = startServer({
    settings,
    databaseUrl: postgres.url,
    port: serverPort,
    devOrigin: isDev ? DEV_ORIGIN : undefined,
  });
  server = started;
  await waitForServer(serverPort, started);
  // A crash later on is reported, not left as a window that stops loading.
  // Quitting and restarting replace `server` first, so neither counts.
  void started.exited.then(() => {
    if (!quitting && server === started) void fail(new Error("The server stopped unexpectedly."));
  });
  if (isDev) startVite();
}

let vite: ChildProcess | null = null;
function startVite(): void {
  if (vite) return;
  const web = path.resolve(__dirname, "../../apps/web");
  vite = spawn(path.resolve(web, "../../node_modules/.bin/vite"), [], {
    cwd: web,
    env: { ...process.env, PROXY_TARGET: `http://localhost:${serverPort}` },
    stdio: "inherit",
  });
}

async function stopServices(): Promise<void> {
  vite?.kill("SIGTERM");
  vite = null;
  await server?.stop();
  server = null;
  await postgres?.stop();
  postgres = null;
}

async function restartServer(): Promise<void> {
  await server?.stop();
  server = null;
  await startServices();
  mainWindow?.loadURL(pageOrigin());
}

/** Reports how the first-run import went, then forgets it. */
async function reportImport(): Promise<void> {
  if (!settings.pendingImport) return;
  const file = path.join(dataPaths().appData, "import-result.json");
  settings.pendingImport = undefined;
  saveSettings(settings);
  if (!existsSync(file)) return;
  const result = JSON.parse(readFileSync(file, "utf8")) as
    | { ok: true; pathsUpdated: number; checked: number; found: number; missingExample: string | null }
    | { ok: false; error: string };
  rmSync(file, { force: true });
  if (!result.ok) {
    await dialog.showMessageBox({
      type: "error",
      message: "Your library could not be imported",
      detail: `${result.error}\n\nThe app started with an empty library. You can try again from Settings → Backups.`,
    });
  } else if (result.checked > 0 && result.found < result.checked) {
    await dialog.showMessageBox({
      type: "warning",
      message: "Library imported, but some videos weren't found",
      detail:
        `${result.found} of ${result.checked} sampled files are where the library expects them. ` +
        `For example, this one is missing:\n${result.missingExample}\n\n` +
        `Check that every drive is connected, and that the folder chosen at setup is the one ` +
        `Docker mounted as /media.`,
    });
  } else {
    await dialog.showMessageBox({
      type: "info",
      message: "Your library has been imported",
      detail: "Posters and previews are rebuilt in the background over the next while.",
    });
  }
}

async function fail(error: unknown): Promise<never> {
  const { response } = await dialog.showMessageBox({
    type: "error",
    message: "Arc Light couldn't start",
    detail: `${error instanceof Error ? error.message : String(error)}\n\n${recentLog()}`.slice(0, 4000),
    buttons: ["Quit", "Reveal Logs"],
    defaultId: 0,
  });
  if (response === 1) await shell.openPath(dataPaths().logs);
  await stopServices();
  app.exit(1);
  throw error;
}

// --- windows ---------------------------------------------------------------

function showMain(): void {
  if (mainWindow) {
    mainWindow.show();
    mainWindow.focus();
    return;
  }
  const bounds = settings.windowBounds;
  mainWindow = new BrowserWindow({
    width: bounds?.width ?? 1440,
    height: bounds?.height ?? 900,
    x: bounds?.x,
    y: bounds?.y,
    minWidth: 900,
    minHeight: 600,
    title: "Arc Light",
    backgroundColor: "#0b0b0f",
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      sandbox: true,
      contextIsolation: true,
    },
  });
  mainWindow.once("ready-to-show", () => mainWindow?.show());

  // The library's own pages stay in the window; anything else (StashDB,
  // a performer's links) opens in the default browser.
  const own = (url: string) => {
    try {
      return new URL(url).origin === pageOrigin();
    } catch {
      return false;
    }
  };
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (!own(url)) void shell.openExternal(url);
    return { action: own(url) ? "allow" : "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (!own(url)) {
      event.preventDefault();
      void shell.openExternal(url);
    }
  });

  // Closing hides: the library keeps scanning in the menu bar until Quit.
  mainWindow.on("close", (event) => {
    if (mainWindow) {
      settings.windowBounds = mainWindow.getBounds();
      saveSettings(settings);
    }
    if (!quitting) {
      event.preventDefault();
      mainWindow?.hide();
    }
  });
  mainWindow.on("closed", () => {
    mainWindow = null;
  });
  void mainWindow.loadURL(pageOrigin());
}

function showLoading(message: string): BrowserWindow {
  const win = new BrowserWindow({
    width: 420,
    height: 220,
    resizable: false,
    frame: false,
    backgroundColor: "#0b0b0f",
    webPreferences: { sandbox: true },
  });
  void win.loadFile(path.join(__dirname, "loading.html"), { query: { message } });
  return win;
}

// --- Touch ID --------------------------------------------------------------

const TOUCH_ID_REASONS: Record<string, string> = {
  register: "set up Touch ID for Arc Light",
  privacy: "turn off discreet mode",
  vault: "open the vault",
  login: "sign in to Arc Light",
};

/**
 * Asks for a fingerprint and, on success, signs the server's challenge
 * with the key only this process and the server hold (server
 * api/desktopUnlock.ts). Null when cancelled or unavailable.
 */
ipcMain.handle("touch-id", async (event, purpose: unknown, challenge: unknown) => {
  // Only the library's own page, in the main window, may ask.
  if (!mainWindow || event.sender !== mainWindow.webContents) return null;
  if (new URL(event.senderFrame?.url ?? "about:blank").origin !== pageOrigin()) return null;
  if (typeof purpose !== "string" || !(purpose in TOUCH_ID_REASONS)) return null;
  if (typeof challenge !== "string" || !/^[0-9a-f]{64}$/.test(challenge)) return null;
  if (!systemPreferences.canPromptTouchID()) {
    await dialog.showMessageBox(mainWindow, {
      type: "info",
      message: "Touch ID isn't available on this Mac",
      detail: "Use your password instead.",
    });
    return null;
  }
  try {
    await systemPreferences.promptTouchID(TOUCH_ID_REASONS[purpose]);
  } catch {
    return null;
  }
  return createHmac("sha256", settings.desktopKey).update(`${purpose}:${challenge}`).digest("hex");
});

// --- menu bar --------------------------------------------------------------

function buildTray(): void {
  const icon = nativeImage
    .createFromPath(path.join(__dirname, "icon.png"))
    .resize({ width: 18, height: 18 });
  if (!tray) {
    tray = new Tray(icon);
    tray.setToolTip("Arc Light");
  }
  const loginItem = app.getLoginItemSettings().openAtLogin;
  const template: MenuItemConstructorOptions[] = [
    { label: "Open Arc Light", click: showMain },
    { type: "separator" },
    {
      label: "Open at Login",
      type: "checkbox",
      checked: loginItem,
      click: (item) => {
        app.setLoginItemSettings({ openAtLogin: item.checked });
      },
    },
    {
      label: "Allow Other Devices on the Network",
      type: "checkbox",
      checked: settings.lanAccess,
      click: async (item) => {
        settings.lanAccess = item.checked;
        saveSettings(settings);
        await restartServer().catch(fail);
      },
    },
    {
      label: "Choose Backup Folder…",
      click: async () => {
        const result = await dialog.showOpenDialog({
          title: "Where should backups go?",
          properties: ["openDirectory", "createDirectory"],
        });
        if (result.canceled) return;
        settings.backupFolder = result.filePaths[0];
        saveSettings(settings);
        await restartServer().catch(fail);
      },
    },
    { type: "separator" },
    { label: "Show Data Folder", click: () => void shell.openPath(dataPaths().root) },
    { label: "Show Logs", click: () => void shell.openPath(dataPaths().logs) },
    { type: "separator" },
    { label: "Quit Arc Light", accelerator: "Command+Q", click: () => app.quit() },
  ];
  tray.setContextMenu(Menu.buildFromTemplate(template));
}

// --- lifecycle -------------------------------------------------------------

app.on("second-instance", showMain);
app.on("activate", () => {
  if (server) showMain();
});
// Hidden windows don't quit the app; only Quit does.
app.on("window-all-closed", () => {});

app.on("before-quit", (event) => {
  if (quitting) return;
  quitting = true;
  event.preventDefault();
  // Server first, so nothing is mid-write when Postgres goes down.
  void stopServices().finally(() => app.exit(0));
});

app.whenReady().then(async () => {
  const paths = dataPaths();
  for (const dir of [paths.root, paths.appData, paths.backups, paths.logs]) {
    mkdirSync(dir, { recursive: true });
  }
  settings = loadSettings();
  saveSettings(settings); // Persists the generated secrets on first run.

  if (!settings.mediaFolder) {
    const choice = await runSetup();
    settings.mediaFolder = choice.mediaFolder;
    settings.stashdbApiKey = choice.stashdbApiKey || undefined;
    settings.tpdbApiKey = choice.tpdbApiKey || undefined;
    if (choice.backupFile) settings.pendingImport = stageBackup(choice.backupFile);
    saveSettings(settings);
  }

  const loading = showLoading(
    settings.pendingImport ? "Importing your library…" : "Starting Arc Light…",
  );
  try {
    await startServices();
  } catch (err) {
    loading.destroy();
    await fail(err);
  }
  loading.destroy();
  buildTray();
  showMain();
  await reportImport();
});
