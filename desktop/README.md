# Arc Light for Mac

Arc Light as one self-contained Mac app (Apple Silicon). It brings its own Postgres 17
(with pgvector), `pg_dump`/`psql` and ffmpeg/ffprobe, and runs the same server and web app
as the Docker version. Docker isn't needed.

Everything the app keeps is in `~/Library/Application Support/Arc Light/`:

| Folder / file   | What it holds                                         |
|-----------------|-------------------------------------------------------|
| `pg/`           | the database                                          |
| `app-data.noindex/` | posters, previews, sprites, uploaded images (hidden from Spotlight) |
| `backups/`      | backups (choose another folder from the menu bar)     |
| `logs/`         | `server.log`, `postgres.log`                          |
| `settings.json` | library folder, API keys, port, generated secrets     |

## The menu bar

**Click** the menu bar icon (or press ⌃⌥⌘K from any app, which opens it at the search box) for
a panel:

- **Now playing:** what's playing in the main window, with play/pause, 10 seconds back and
  on, next in queue, a fire mark and volume. Click the title to bring the window forward.
- **Search:** performers, studios and videos as you type. Enter searches the library.
- **Muse of the week**, and your **pinned performers** as a list.
- **Resume:** your three most recent unfinished videos. **New drops:** this week's unwatched
  videos from who you follow that you haven't started.
- **You:** your rank and season level, this week's quests, and for the owner the Inbox count,
  any scan in progress and a **Scan now** button.
- Footer: open the app, switch **discreet mode** and **private viewing**, and **Panic**.

Hover or focus a video for its silent preview (not in discreet mode). Right-click one to
resume it, play it from the start, add it to the queue, save it for later or mark it
watched. The arrow keys move through everything and Enter picks; Escape closes the panel.

**Right-click** the icon for the settings menu: the panic and search shortcuts, the session
timer's time left beside the icon (on by default), the new-drops count beside it and
notifications about new drops (both off by default), Open at Login, network access, the
backup folder, and Quit.

**Panic** (⌃⌥⌘H by default, from any app, or from the panel or menu) pauses playback, locks
Arc Light behind its cover (or signs out when no privacy password or Touch ID is set) and
hides every window.

The app reopens on the screen it was left on: quit while it is showing its cover (Focus)
and it comes back as Focus, Touch ID screen included; switch back to Arc Light and it opens
as Arc Light from then on. In the browser the cover lasts only for that session.

**New-drop notifications** say only how many new videos there are, never what or who, and
never appear under a disguise or while the app is locked.

The panel shows nothing while the app is locked, signed out, picking a profile or showing
the decoy: only a button to open it. In discreet mode it blurs pictures (and names too when
the main window does), plays no previews and shows your level without the rank's name.
Under a disguise the icon is a plain page and the tooltip and menu use the disguise's name.

## Build the app

On the Mac, from this folder. The first build compiles pgvector, which needs Xcode's
command-line tools (`xcode-select --install`, once):

```sh
npm install
npm run dist          # → out/Arc Light-<version>-arm64.dmg
```

`npm run dist` does three things:

1. Downloads Postgres and ffmpeg into `resources/` and builds pgvector for that Postgres,
   once. If pgvector can't be built it says so and carries on: the app works, without the
   AI features that need it.
2. Builds the web app and the server into `staging/`.
3. Packages the app and its DMG.

Open the DMG and drag Arc Light to Applications. The app is unsigned, so open it the first
time with right-click → **Open**.

### Local AI

Search by meaning, More like this by meaning, and Ask in ⌘K run on
[Ollama](https://ollama.com), on this Mac. The taste engine and the library map also use
what it learns (the map names its regions with Ask's model), and fall back to tags, muses
and studios without it. To use them:

1. Install Ollama and open it.
2. Pull the two models:
   ```sh
   ollama pull nomic-embed-text
   ollama pull qwen3:4b-instruct-2507
   ```
3. Right-click the menu bar icon and turn on **Local AI (Ollama)**. The server restarts,
   then gives every video its vector in the background; search by meaning appears once
   that's done.

Visual search (photos and moments by what the picture shows) comes on with Local AI and
needs no Ollama model: the app downloads a small image model (about 90 MB) the first
time. It then indexes your photos and videos in the background whenever the app is open, plugged
in or not. While you use the Mac, or on battery, it works at about half pace; it pauses
while a video plays, while Ask answers, and on battery below 20%, then carries on where it
stopped. Results appear in ⌘K as the index fills. **Sync library** starts it straight away.
The top bar shows how far it's got, and quitting before it's done asks first. Closing the
window is fine: it carries on from the menu bar.

Updating means building a new DMG and replacing the app. Your library is in Application
Support, so it stays, and new database migrations run on the next launch.

## Develop

```sh
npm run dev
```

This starts the app from the repo:

- The server runs from `apps/server/src` and restarts on save.
- The window shows Vite on `localhost:5173`, so UI changes appear instantly.
- It uses its own **Arc Light Dev** data folder, so it never touches your real library.

## Coming from Docker

1. In the Docker version, go to **Settings → Backups** and make a backup.
2. In the app's setup screen:
   - Choose the folder Docker mounted as `/media`. That's `MEDIA_ROOT` in your `.env`.
   - Choose the backup.
3. The app restores it, then rewrites the stored paths:
   - `/media/…` → the chosen folder
   - `/host/volumes/…` → `/Volumes/…`
   - `/host/home/…` → your home folder
4. It then checks that a sample of the videos is where it expects.

Posters and previews rebuild in the background.

## How it fits together

- `src/main.ts` drives everything:
  - shows the setup screen on first run
  - starts Postgres (`src/postgres.ts`) on a free port, listening on 127.0.0.1 only
  - starts the server (`src/server.ts`) with Electron's own Node and a fixed environment
  - waits for `/api/health`, then opens the window
- **The menu bar companion** (`src/companion.ts` and the menu bar section of `src/main.ts`):
  - The panel is a hidden, non-activating window that loads `/companion`
    (`apps/web/src/pages/CompanionPage.tsx`) in the main window's session.
  - The main window reports whether its library is on screen, and its discreet settings
    (`apps/web/src/lib/desktopShell.ts`). It counts as open only after it says so: a
    reload, a crash or a lock puts the panel back to showing nothing.
  - IPC is checked by window and origin: only the main window may report, and only the
    panel may read the report, open pages or panic.
- **Quitting** (⌘Q or the menu bar) stops the server and then Postgres. Closing the window
  closes it, as in any Mac app, full screen included; the server, the menu bar and the
  shortcuts keep running, and the Dock icon or Open brings a new window.
- **Discreet mode and passkey sign-in** use native Touch ID (`systemPreferences.promptTouchID`):
  - An unsigned app can't use WebAuthn passkeys.
  - The page gets a challenge from the server. The main process asks for a fingerprint and
    signs the challenge with a per-install key the page never sees.
  - See `apps/server/src/api/desktopUnlock.ts`.
  - You set Touch ID up once in **Settings → Privacy**, as you would a passkey.
