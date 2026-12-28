# Plan: Mac app privacy — screen capture, sleep, Spotlight

**Status:** queued (2026-12-28), not started. Planned and agreed with the owner;
build only when asked.

## Context
The Mac app ([desktop/](../desktop/)) already has a disguise, a panic shortcut
and an idle lock. Three gaps remain where the library can show up somewhere it
shouldn't:
1. Screen sharing, screenshots and screen recordings capture the window.
2. Closing the lid or locking the Mac leaves the video where it was, until the idle lock.
3. Thumbnails, previews and stills sit as plain image files in the app's data folder, where Spotlight can index them and Quick Look can show them.

All three live in the Electron main process ([desktop/src/main.ts](../desktop/src/main.ts)). Each is small, and together they're about half a day.

## 1. Invisible to screen sharing and screenshots
- **What the user sees:** in Zoom, Meet or Teams screen shares, macOS screenshots and screen recordings, Arc Light's windows show as blank. On your own screen they look normal.
- **The setting:** "Hide from screen sharing", on by default.
- **How:**
  - `win.setContentProtection(true)` on the main window, the menu bar panel and the setup window, at creation (the `new BrowserWindow` calls in main.ts).
  - It's re-applied when the setting changes.
  - The setting is `hideFromCapture: boolean` (default true) in [desktop/src/settings.ts](../desktop/src/settings.ts), shown as a checkbox in the menu bar's settings menu next to the existing ones.
- **Caveat for the Guide:** a phone camera pointed at the screen can still see it. Only software capture is blocked.

## 2. Lock and pause when the Mac sleeps
- **What the user sees:** closing the lid, the Mac going to sleep or locking the screen pauses playback and locks Arc Light at once. On return, the lock screen is showing, not the video.
- **The setting:** "Lock when the Mac sleeps", on by default.
- **How:**
  - `powerMonitor.on("suspend")` and `powerMonitor.on("lock-screen")` in main.ts.
  - These send the page the same message panic does (`companion:panic`, which already pauses, locks and puts up the cover), but without hiding the windows.
  - The setting is `lockOnSleep: boolean` (default true) in settings.ts.

## 3. Keep thumbnails out of Spotlight
- **What changes:** Spotlight skips any folder whose name ends in `.noindex`. The generated images move to such a folder, so they never appear in Spotlight searches or "Recents". There's nothing to see in the app.
- **How:**
  - In [desktop/src/paths.ts](../desktop/src/paths.ts), `dataPaths().appData` becomes `app-data.noindex`.
  - On start, an existing `app-data` is renamed once, before the server starts, so nothing is regenerated.
  - Backups and logs stay where they are.
  - Re-indexing what Spotlight already holds isn't needed: macOS drops entries for paths that are gone.

## Verification
- **Unit tests:** the settings defaults, and that the paths migration renames once and is a no-op the second time.
- **On the Mac:**
  - Share the screen in a call (or use ⇧⌘5 to record), and the window is blank in the capture.
  - Toggle the setting off, and it's captured.
  - Close the lid mid-video, reopen, and it's paused and locked.
  - After the move, `mdfind -name .jpg -onlyin "~/Library/Application Support/Arc Light"` finds no thumbnails.
  - The app still shows every thumbnail.
