// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  Notification,
  powerMonitor,
  shell,
  systemPreferences,
  Tray,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  type MenuItemConstructorOptions,
} from "electron";
import { spawn, type ChildProcess } from "node:child_process";
import { createHmac } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { dataPaths, isDev, moveAppDataOutOfSpotlight, useDataFolder } from "./paths";
import { freePort, startPostgres, type Postgres } from "./postgres";
import { recentLog, startServer, waitForServer, type RunningServer } from "./server";
import { DEFAULT_PANIC_SHORTCUT, DEFAULT_SEARCH_SHORTCUT, loadSettings, saveSettings, type Settings } from "./settings";
import {
  CLOSED,
  PANEL_HEIGHT,
  PANEL_WIDTH,
  REAL_LOOK,
  monogramIcon,
  isAppPath,
  panelPosition,
  plainIcon,
  readCommand,
  readLook,
  readNowPlaying,
  readShellState,
  trayTitle,
  type Look,
  type NowPlaying,
  type ShellState,
} from "./companion";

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
let trayMenu: Menu | null = null;
let panel: BrowserWindow | null = null;
let panelHiddenAt = 0;
/** What the main window last said it shows; closed until it says otherwise. */
let shellState: ShellState = CLOSED;
/** What the main window says is playing; only passed on while it's open. */
let nowPlaying: NowPlaying | null = null;
let look: Look = REAL_LOOK;
let quitting = false;

const log = (line: string) => console.log(line);

/** The address the window shows: Vite in dev, the server otherwise. */
const pageOrigin = () => (isDev ? DEV_ORIGIN : `http://localhost:${serverPort}`);

/** Whether a URL is one of the library's own pages. */
function isOwnUrl(url: string): boolean {
  try {
    return new URL(url).origin === pageOrigin();
  } catch {
    return false;
  }
}

/** Whether an IPC message came from the library's own page in `win`. */
function sentBy(event: IpcMainEvent | IpcMainInvokeEvent, win: BrowserWindow | null): boolean {
  return Boolean(win) && event.sender === win!.webContents && isOwnUrl(event.senderFrame?.url ?? "about:blank");
}

/**
 * Keeps a window out of screen sharing, screenshots and screen recordings
 * while "Hide from Screen Sharing" is on. Every window goes through this as
 * it is made, and all of them again when the setting changes.
 */
function protect(win: BrowserWindow): BrowserWindow {
  win.setContentProtection(settings.hideFromCapture);
  return win;
}

// --- first-run setup -------------------------------------------------------

type SetupResult = {
  mediaFolder: string;
  stashdbApiKey?: string;
  tpdbApiKey?: string;
  backupFile?: string;
};

function runSetup(): Promise<SetupResult> {
  return new Promise((resolve) => {
    const win = protect(
      new BrowserWindow({
        width: 640,
        height: 720,
        resizable: false,
        title: "Set up Arc Light",
        webPreferences: { preload: path.join(__dirname, "setupPreload.js"), sandbox: true },
      }),
    );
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
  setShellState(CLOSED);
  mainWindow?.loadURL(pageOrigin());
  panel?.loadURL(`${pageOrigin()}/companion`);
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
  protect(mainWindow);
  mainWindow.once("ready-to-show", () => mainWindow?.show());

  // The library's own pages stay in the window; anything else (StashDB,
  // a performer's links) opens in the default browser.
  const own = isOwnUrl;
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

  // Closing closes, as in any Mac app: the window goes (and its full-screen
  // Space with it), while the app keeps running in the menu bar and the Dock
  // until Quit. Clicking the Dock icon or Open in the menu opens a new one.
  mainWindow.on("close", () => {
    if (mainWindow) {
      settings.windowBounds = mainWindow.getNormalBounds();
      saveSettings(settings);
    }
  });
  mainWindow.on("closed", () => {
    mainWindow = null;
    setShellState(CLOSED);
  });
  // A new page (a reload, a sign-out's full navigation) or a crashed one has
  // said nothing yet: the panel goes back to showing nothing until it reports
  // in (apps/web src/lib/desktopShell.ts). Not did-start-loading: Chromium
  // fires that for the app's own in-page navigation too, which wiped the
  // report the moment you moved between pages. did-navigate is main-frame,
  // cross-document only.
  mainWindow.webContents.on("did-navigate", () => setShellState(CLOSED));
  mainWindow.webContents.on("render-process-gone", () => setShellState(CLOSED));

  // Back and forward, as in a browser. The page moves between its own pages
  // in place, so in-page navigations count too.
  mainWindow.webContents.on("did-navigate", syncHistoryMenu);
  mainWindow.webContents.on("did-navigate-in-page", syncHistoryMenu);
  mainWindow.on("focus", syncHistoryMenu);
  // A three-finger swipe (when the trackpad is set to swipe between pages
  // with three fingers), and a mouse's side buttons on other systems.
  // Fingers moving right go back, as in Safari.
  mainWindow.on("swipe", (_event, direction) => {
    if (direction === "right") goBack();
    else if (direction === "left") goForward();
  });
  mainWindow.on("app-command", (_event, command) => {
    if (command === "browser-backward") goBack();
    else if (command === "browser-forward") goForward();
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
  protect(win);
  void win.loadFile(path.join(__dirname, "loading.html"), { query: { message } });
  return win;
}

// --- Touch ID --------------------------------------------------------------

const TOUCH_ID_REASONS: Record<string, string> = {
  register: "set up Touch ID for Arc Light",
  privacy: "turn off discreet mode",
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

/**
 * The menu bar companion. Left-click drops down the panel (resume, search,
 * new drops, panic: apps/web src/pages/CompanionPage.tsx); right-click opens
 * the settings menu. A global shortcut panics from any app.
 */

/**
 * The Dock icon follows the mode the window reports (apps/web
 * src/lib/screenMode.ts): Arc Light's in Arc Light mode, lock screen
 * included, and while the library itself is showing; the Focus timer's in
 * Focus mode, so the cover and a closed window never put Arc Light's icon in
 * the Dock or the ⌘Tab switcher. A running app can't change its name or its icon in Finder,
 * Launchpad or the Dock while it's closed: those come from the bundle.
 */
let dockLibrary: boolean | null = null;
function syncDockIcon(library: boolean): void {
  if (process.platform !== "darwin" || !app.dock || dockLibrary === library) return;
  dockLibrary = library;
  const file = path.join(__dirname, library ? "icon.png" : "focusDock.png");
  const image = nativeImage.createFromPath(file);
  if (!image.isEmpty()) app.dock.setIcon(image);
}

function setShellState(next: ShellState): void {
  const previous = shellState;
  shellState = next;
  syncDockIcon(next.open || !look.disguised);
  panel?.webContents.send("shell:state", shellState);
  if (!next.open) setNowPlaying(null);
  updateTrayTitle();
  maybeNotify(previous, next);
}

function setNowPlaying(next: NowPlaying | null): void {
  nowPlaying = shellState.open ? next : null;
  panel?.webContents.send("shell:now-playing", nowPlaying);
}

/**
 * "New in your library" when someone you follow gets a new video. Opt-in,
 * and it says nothing about what: no titles, names or pictures, since a
 * notification shows on a locked screen and over whatever else is open.
 * Never under a disguise, whose point is that the app isn't there. Only
 * known while the library is open, so a locked app stays silent.
 */
function maybeNotify(previous: ShellState, next: ShellState): void {
  if (!next.open || !next.newestDropAt) return;
  const last = settings.lastNotifiedDropAt;
  if (last && Date.parse(next.newestDropAt) <= Date.parse(last)) return;
  // The first one ever seen is where counting starts, not news.
  const first = !last;
  settings.lastNotifiedDropAt = next.newestDropAt;
  saveSettings(settings);
  if (first || !previous.open || !settings.notifyNewDrops || look.disguised || !Notification.isSupported()) return;
  const notification = new Notification({
    title: "New in your library",
    body: next.newDrops === 1 ? "1 new video from who you follow." : `${next.newDrops} new videos from who you follow.`,
    silent: false,
  });
  notification.on("click", () => {
    showMain();
    if (shellState.open) mainWindow?.webContents.send("companion:navigate", "/feed");
  });
  notification.show();
}

/** The time left and the new-drops count beside the icon (companion.ts). */
function updateTrayTitle(): void {
  if (!tray) return;
  tray.setTitle(
    trayTitle(shellState, {
      timeLeft: settings.showTimeLeft,
      dropCount: settings.showDropCount,
      disguised: look.disguised,
    }),
  );
}

ipcMain.on("shell:report", (event, raw: unknown) => {
  if (!sentBy(event, mainWindow)) return;
  setShellState(readShellState(raw));
});

ipcMain.on("shell:look", (event, raw: unknown) => {
  if (!sentBy(event, mainWindow)) return;
  const next = readLook(raw);
  if (next.disguised === look.disguised && next.name === look.name) return;
  look = next;
  buildTray();
  syncDockIcon(shellState.open || !look.disguised);
});

ipcMain.handle("shell:state", (event) => (sentBy(event, panel) ? shellState : CLOSED));

ipcMain.on("shell:now-playing", (event, raw: unknown) => {
  if (!sentBy(event, mainWindow)) return;
  setNowPlaying(readNowPlaying(raw));
});

ipcMain.handle("shell:now-playing", (event) => (sentBy(event, panel) ? nowPlaying : null));

/**
 * The panel's buttons that act in the main window: player controls, the
 * queue, discreet mode, private viewing and a scan. Only to an open library.
 * Turning discreet mode off asks for the password there, so it comes forward.
 */
ipcMain.on("companion:command", (event, raw: unknown) => {
  if (!sentBy(event, panel) || !shellState.open) return;
  const command = readCommand(raw);
  if (!command) return;
  if (command.type === "discreet" && shellState.discreet) {
    hidePanel();
    showMain();
  }
  mainWindow?.webContents.send("companion:command", command);
});

ipcMain.on("companion:show-main", (event) => {
  if (!sentBy(event, panel)) return;
  hidePanel();
  showMain();
});

ipcMain.on("companion:open", (event, path: unknown) => {
  if (!sentBy(event, panel) || !isAppPath(path)) return;
  hidePanel();
  const created = !mainWindow;
  showMain();
  // Only an open library follows it; a locked one just comes forward.
  if (!created && shellState.open) mainWindow?.webContents.send("companion:navigate", path);
});

ipcMain.on("companion:panic", (event) => {
  if (sentBy(event, panel)) panic();
});

function goBack(): void {
  const history = mainWindow?.webContents.navigationHistory;
  if (history?.canGoBack()) history.goBack();
}

function goForward(): void {
  const history = mainWindow?.webContents.navigationHistory;
  if (history?.canGoForward()) history.goForward();
}

/** Dims Back and Forward in the History menu when there's nowhere to go. */
function syncHistoryMenu(): void {
  const menu = Menu.getApplicationMenu();
  const history = mainWindow?.webContents.navigationHistory;
  const back = menu?.getMenuItemById("history-back");
  const forward = menu?.getMenuItemById("history-forward");
  if (back) back.enabled = !!history?.canGoBack();
  if (forward) forward.enabled = !!history?.canGoForward();
}

/**
 * The menu bar's menus: the standard ones the default menu had, plus History
 * with Back (⌘[) and Forward (⌘]). Nothing in it names the library, so it is
 * safe under the disguise.
 */
function buildAppMenu(): void {
  const template: MenuItemConstructorOptions[] = [
    { role: "appMenu" },
    { role: "fileMenu" },
    { role: "editMenu" },
    { role: "viewMenu" },
    {
      label: "History",
      submenu: [
        { id: "history-back", label: "Back", accelerator: "CommandOrControl+[", enabled: false, click: goBack },
        { id: "history-forward", label: "Forward", accelerator: "CommandOrControl+]", enabled: false, click: goForward },
      ],
    },
    { role: "windowMenu" },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/**
 * Hides everything at once. The page locks itself (or signs out when there
 * is no lock), pauses playback and puts up the cover, while the windows go.
 */
function panic(): void {
  mainWindow?.webContents.send("companion:panic");
  setShellState(CLOSED);
  hidePanel();
  mainWindow?.hide();
  app.hide();
}

function createPanel(): BrowserWindow {
  const win = new BrowserWindow({
    // A non-activating panel: dropping it down doesn't bring the main
    // window forward with it, as activating the app would.
    type: "panel",
    width: PANEL_WIDTH,
    height: PANEL_HEIGHT,
    show: false,
    frame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    backgroundColor: "#0b0b0f",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      sandbox: true,
      contextIsolation: true,
    },
  });
  protect(win);
  win.setAlwaysOnTop(true, "pop-up-menu");
  // Over full-screen apps and on every Space, like a menu. Without
  // skipTransformProcessType, Electron briefly turns the whole app into a
  // menu-bar-only one to do this, and macOS goes on treating it as one: Stage
  // Manager then left the main window on screen when every other app's moved
  // to the side. The panel's own collection behaviour is enough on its own.
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  win.on("blur", () => {
    if (!win.webContents.isDevToolsOpened()) hidePanel();
  });
  win.webContents.on("before-input-event", (event, input) => {
    if (input.type === "keyDown" && input.key === "Escape") {
      event.preventDefault();
      hidePanel();
    }
  });
  // The panel never navigates: its links go to the main window over IPC.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (!isOwnUrl(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event) => event.preventDefault());
  win.on("closed", () => {
    if (panel === win) panel = null;
  });
  void win.loadURL(`${pageOrigin()}/companion`);
  return win;
}

function hidePanel(): void {
  if (panel?.isVisible()) {
    panel.hide();
    panelHiddenAt = Date.now();
  }
}

function togglePanel(): void {
  if (!tray) return;
  if (!panel) panel = createPanel();
  if (panel.isVisible()) {
    hidePanel();
    return;
  }
  // The click that blurred the panel (and so hid it) is this one: leave it shut.
  if (Date.now() - panelHiddenAt < 250) return;
  showPanel();
}

/** The search shortcut: the panel, from any app, with its search box ready. */
function openPanelAtSearch(): void {
  if (!tray) return;
  if (!panel) panel = createPanel();
  if (!panel.isVisible()) showPanel();
  panel.webContents.send("companion:focus-search");
}

function showPanel(): void {
  if (!tray || !panel) return;
  // Ask for a fresh report rather than trusting the last one. Only an
  // unlocked library answers, so this can show more only when it should.
  mainWindow?.webContents.send("shell:ping");
  const { x, y } = panelPosition(tray.getBounds());
  panel.setPosition(x, y, false);
  panel.show();
  panel.focus();
}

const PANIC_SHORTCUTS: { label: string; accelerator: string }[] = [
  { label: "⌃⌥⌘H", accelerator: DEFAULT_PANIC_SHORTCUT },
  { label: "⌃⌥⌘P", accelerator: "Control+Alt+Command+P" },
  { label: "⌃⌥⌘L", accelerator: "Control+Alt+Command+L" },
  { label: "Off", accelerator: "" },
];

const SEARCH_SHORTCUTS: { label: string; accelerator: string }[] = [
  { label: "⌃⌥⌘K", accelerator: DEFAULT_SEARCH_SHORTCUT },
  { label: "⌃⌥⌘F", accelerator: "Control+Alt+Command+F" },
  { label: "⌃⌥⌘S", accelerator: "Control+Alt+Command+S" },
  { label: "Off", accelerator: "" },
];

/**
 * (Re)registers both global shortcuts from settings. Returns which, if
 * any, macOS refused (another app has it).
 */
function registerShortcuts(): { panic: boolean; search: boolean } {
  globalShortcut.unregisterAll();
  const register = (accelerator: string, run: () => void) => {
    if (!accelerator) return true;
    try {
      return globalShortcut.register(accelerator, run);
    } catch {
      return false;
    }
  };
  return {
    panic: register(settings.panicShortcut, panic),
    search: register(settings.searchShortcut, openPanelAtSearch),
  };
}

async function chooseShortcut(which: "panic" | "search", accelerator: string): Promise<void> {
  const key = which === "panic" ? "panicShortcut" : "searchShortcut";
  const previous = settings[key];
  settings[key] = accelerator;
  if (!registerShortcuts()[which]) {
    settings[key] = previous;
    registerShortcuts();
    await dialog.showMessageBox({
      type: "warning",
      message: "That shortcut is taken",
      detail: `Another app is already using it. The ${which} shortcut is unchanged.`,
    });
  } else {
    saveSettings(settings);
  }
  buildTray();
}

function buildTray(): void {
  // Monochrome so it sits in the menu bar like the others. Under a disguise,
  // a plain page and the disguise's name.
  const icon = look.disguised ? plainIcon() : monogramIcon();
  if (!tray) {
    tray = new Tray(icon);
    tray.on("click", togglePanel);
    tray.on("right-click", () => {
      hidePanel();
      if (trayMenu) tray?.popUpContextMenu(trayMenu);
    });
  } else {
    tray.setImage(icon);
  }
  tray.setToolTip(look.name);
  const name = look.name;
  const loginItem = app.getLoginItemSettings().openAtLogin;
  const current = PANIC_SHORTCUTS.find((s) => s.accelerator === settings.panicShortcut);
  const currentSearch = SEARCH_SHORTCUTS.find((s) => s.accelerator === settings.searchShortcut);
  const template: MenuItemConstructorOptions[] = [
    { label: `Open ${name}`, click: showMain },
    { label: "Panic: Hide Everything", click: panic },
    { type: "separator" },
    {
      label: `Panic Shortcut${current ? ` (${current.label})` : ""}`,
      submenu: PANIC_SHORTCUTS.map((choice) => ({
        label: choice.label,
        type: "radio" as const,
        checked: choice.accelerator === settings.panicShortcut,
        click: () => void chooseShortcut("panic", choice.accelerator),
      })),
    },
    {
      label: `Search Shortcut${currentSearch ? ` (${currentSearch.label})` : ""}`,
      submenu: SEARCH_SHORTCUTS.map((choice) => ({
        label: choice.label,
        type: "radio" as const,
        checked: choice.accelerator === settings.searchShortcut,
        click: () => void chooseShortcut("search", choice.accelerator),
      })),
    },
    {
      label: "Show Time Left",
      type: "checkbox",
      checked: settings.showTimeLeft,
      click: (item) => {
        settings.showTimeLeft = item.checked;
        saveSettings(settings);
        updateTrayTitle();
      },
    },
    {
      label: "Show New Drops Count",
      type: "checkbox",
      checked: settings.showDropCount,
      click: (item) => {
        settings.showDropCount = item.checked;
        saveSettings(settings);
        updateTrayTitle();
      },
    },
    {
      label: "Notify About New Drops",
      type: "checkbox",
      checked: settings.notifyNewDrops,
      click: (item) => {
        settings.notifyNewDrops = item.checked;
        saveSettings(settings);
      },
    },
    {
      label: "Hide from Screen Sharing",
      type: "checkbox",
      checked: settings.hideFromCapture,
      click: (item) => {
        settings.hideFromCapture = item.checked;
        saveSettings(settings);
        for (const win of BrowserWindow.getAllWindows()) protect(win);
      },
    },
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
      // Search by meaning, More like this and Ask in ⌘K, through Ollama
      // running on this Mac. Restarts the server, which reads it at start.
      label: "Local AI (Ollama)",
      type: "checkbox",
      checked: settings.localAi,
      click: async (item) => {
        settings.localAi = item.checked;
        saveSettings(settings);
        await restartServer().catch(fail);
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
    { label: `Quit ${name}`, accelerator: "Command+Q", click: () => app.quit() },
  ];
  // Not setContextMenu: on a Mac that would open the menu on left-click too,
  // where the panel goes.
  trayMenu = Menu.buildFromTemplate(template);
  updateTrayTitle();
}

// --- lifecycle -------------------------------------------------------------

app.on("second-instance", showMain);
app.on("activate", () => {
  if (server) showMain();
});
// Hidden windows don't quit the app; only Quit does.
app.on("window-all-closed", () => {});

app.on("will-quit", () => globalShortcut.unregisterAll());

// Closing the lid, the Mac going to sleep or its screen locking: the page
// pauses whatever plays, and locks if "Lock when I switch away" is on
// (apps/web src/lib/autoLock.ts). The windows stay; hiding them is panic's job.
const onSleep = () => mainWindow?.webContents.send("shell:sleep");
app.whenReady().then(() => {
  // powerMonitor can only be used once the app is ready.
  powerMonitor.on("suspend", onSleep);
  powerMonitor.on("lock-screen", onSleep);
  // Shutting the Mac down never waits on a question.
  powerMonitor.on("shutdown", () => {
    quitSettled = true;
  });
});

/** Quitting needs no question: it was answered, or the Mac is shutting down. */
let quitSettled = false;
let askingToQuit = false;

/**
 * Asked when the server is still reading the library. Nothing finished is
 * lost by quitting, but nothing more gets done until the app is open again.
 */
async function confirmQuit(): Promise<void> {
  if (askingToQuit) return;
  askingToQuit = true;
  const { response } = await dialog.showMessageBox({
    type: "question",
    message: "Your library is still being prepared",
    detail:
      "Keep the app running to let it finish. You can close the window; it carries on from the menu bar.\n\n" +
      "If you quit, what's done is kept, and the rest continues next time you open the app.",
    buttons: ["Keep Running", "Quit Anyway"],
    defaultId: 0,
    cancelId: 0,
  });
  askingToQuit = false;
  if (response !== 1) return;
  quitSettled = true;
  app.quit();
}

app.on("before-quit", (event) => {
  if (quitting) return;
  if (!quitSettled && server?.gettingReady()) {
    event.preventDefault();
    void confirmQuit();
    return;
  }
  quitting = true;
  event.preventDefault();
  // Server first, so nothing is mid-write when Postgres goes down.
  void stopServices().finally(() => app.exit(0));
});

app.whenReady().then(async () => {
  // Focus from the start, before the window has said anything.
  syncDockIcon(false);
  buildAppMenu();
  // Before anything makes the new folder, and long before the server starts.
  if (moveAppDataOutOfSpotlight()) log("Moved app-data to app-data.noindex, out of Spotlight.");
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
  // Loaded now, hidden, so the first click drops it down at once.
  panel = createPanel();
  const registered = registerShortcuts();
  if (!registered.panic) log(`Panic shortcut ${settings.panicShortcut} is taken by another app.`);
  if (!registered.search) log(`Search shortcut ${settings.searchShortcut} is taken by another app.`);
  showMain();
  await reportImport();
});
