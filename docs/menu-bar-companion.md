# Menu bar companion (Mac app)

Status: **built (2026-12-19).** What shipped differs from the plan below in a few places:

- **New drops** lists from `GET /api/following/feed?order=added&unwatched=true`, filtered
  to the summary's window, because `/api/following/summary` returns only a count.
- **Lock state** comes from the main window, not the panel: it reports open only while its
  library frame is mounted (`apps/web/src/lib/desktopShell.ts`). No report counts as locked.
- **The vault section** no longer applies: the vault was removed (`abf1f42`).
- **The panic shortcut** is chosen from presets in the right-click menu (⌃⌥⌘H, ⌃⌥⌘P,
  ⌃⌥⌘L or Off), not recorded freely. Panic doesn't mute the system volume; it pauses playback.
- **The icons** are drawn in code as template images (`desktop/src/companion.ts`).

The user guide is in `desktop/README.md` → The menu bar.

## Context

The Mac app in `desktop/` (Electron) runs Arc Light's own server and Postgres,
and already has a menu bar (tray) icon. Today that icon only opens a menu of
settings: Open, Open at Login, network access, backup folder, data and logs,
and Quit.

The companion turns that icon into a small control panel that is always one
click away. It can resume what you were watching, search, show new drops from
the people you follow, and hide everything instantly with a panic button that
works even when Arc Light isn't the focused app.

Building it into the existing Electron app, instead of a separate Swift app,
means:
- no second codebase
- no pairing or extra access key: the panel shares the main window's signed-in
  session
- it ships in the same DMG

This only covers the Mac app. The Docker version, opened in a browser, has no
menu bar icon.

## What exists to build on

- **`desktop/src/main.ts`**
  - `buildTray()` builds the tray and its context menu.
  - Closing `mainWindow` closes it, as in any Mac app (the app keeps running
    until Quit), and `showMain()` opens a new one.
  - IPC is already in use (`touch-id`, `setup:*`).
- **`desktop/src/preload.ts`** exposes `window.arcDesktop` to the page,
  currently only `touchId()`.
- **Panic and lock in the web app**
  - `apps/web/src/lib/appearance.tsx`: the in-page panic key Ctrl/⌘+Shift+H
    turns discreet mode on. It only works while the window has focus.
  - `apps/web/src/lib/autoLock.ts`: locks through the lock-on-open screen
    (`AppOpenGate`), or signs out when no privacy password or passkey is set.
- **Endpoints the panel needs** (all already exist and are profile-scoped):
  - `GET /api/continue-watching`: unfinished videos.
  - `GET /api/search/suggestions?q=`: quick search.
  - `GET /api/following/summary`: unwatched videos from followed performers and
    studios that arrived in the last week (what the notification bell uses).

## How it works

### 1. Left-click: the panel
- A frameless, always-on-top `BrowserWindow`, about 360×480, positioned under
  the tray icon (`tray.getBounds()`). It hides on blur and toggles on each
  click.
- It loads a new lightweight web route, **`/companion`**, from the same origin
  as the main window. It uses the same default session, so it is signed in
  whenever the main window is.
- What's in it:
  - **Resume:** the top 3 from `/api/continue-watching`, as thumbnail, title and
    time left.
  - **Search:** a search box over `/api/search/suggestions`, with results as you
    type.
  - **New drops:** the list from `/api/following/summary`, with a count.
  - A footer with **Open Arc Light** and **Panic**.
- Clicking any result calls `arcDesktop.openInMain(path)`. The main process
  shows the main window, sends it a `companion:navigate` IPC message, and the
  page routes to that path, for example `/watch/123`.

### 2. Right-click: the existing menu
The current settings menu stays as it is, on right-click (`tray.popUpContextMenu`).
Add one item to it: **Panic: hide everything**.

### 3. Global panic shortcut
- Registered with `globalShortcut.register` when the app starts, and released
  on quit.
- Proposed default: **⌃⌥⌘H**. Plain ⌘⇧H isn't usable, because Finder uses it
  for "Home folder". The shortcut can be changed from the tray menu (saved in
  `settings.json`).
- What it does, in order:
  1. Sends `companion:panic` to the page, which runs the existing lock (or
     signs out when no lock is configured) and pauses any playback.
  2. Hides the panel and the main window, then `app.hide()`.
- This works from any app, because it doesn't need Arc Light to be focused.

### 4. Discreet by default
- **Locked, discreet, decoy:**
  - While locked, the panel shows only "Open Arc Light to unlock", with no
    titles or thumbnails.
  - In discreet mode, thumbnails are blurred and titles hidden, just as the
    main window does.
  - A decoy session shows an empty panel, as the decoy library would.
- **Vault:** vault items never appear in the panel. Check that
  `/api/continue-watching` and `/api/following/summary` already apply the vault
  filter (`hiddenGate`), and add it if not.
- **Icon:**
  - A monochrome template image by default, so it blends into the menu bar.
  - When the disguise is on, the icon matches it and has a neutral tooltip.
  - Count of new drops: off by default, and optionally shown next to the icon
    (`tray.setTitle`).

## Files to change

| File | Change |
|---|---|
| `desktop/src/main.ts` | Tray click handlers, the panel window, `globalShortcut`, IPC (`companion:open`, `companion:panic`, `companion:navigate`), and the Panic item in the menu |
| `desktop/src/preload.ts` | Extend `arcDesktop` with `openInMain(path)`, `panic()` and `onNavigate(cb)`, `onPanic(cb)` |
| `desktop/src/settings.ts` | `panicShortcut`, `showDropCount` |
| `apps/web/src/pages/CompanionPage.tsx` (new) | The panel UI: compact, with no app shell |
| `apps/web/src/router.tsx` | The `/companion` route |
| `apps/web/src/lib/desktopBridge.ts` (new) | A typed wrapper over `window.arcDesktop`. Its handlers for navigate and panic are wired in the app shell |
| `desktop/README.md` | Describe the panel and the shortcut |

## Verification
- **Web unit tests** (`CompanionPage.test.tsx`):
  - resume, search and drops render
  - the locked, discreet and decoy states show nothing sensitive
  - clicking a result calls the bridge
- **On the Mac** (`cd desktop && npm run dev`):
  - click the icon and check the panel's position, hide on blur, and that
    results open in the main window
  - press ⌃⌥⌘H while another app is focused: Arc Light locks and disappears
  - lock the app, then open the panel: nothing is shown
- This can only be built and checked on a Mac. The Linux dev machine can run
  the web tests only.

## Open questions
- The panic shortcut default (⌃⌥⌘H?), and whether panic should also mute the
  system volume.
- Whether to show the new-drops count next to the menu bar icon by default.
