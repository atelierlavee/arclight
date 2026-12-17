# Arc Light for Mac

Arc Light as one self-contained Mac app (Apple Silicon). It brings its own Postgres 17,
`pg_dump`/`psql` and ffmpeg/ffprobe, and runs the same server and web app as the Docker
version. Docker isn't needed.

Everything the app keeps is in `~/Library/Application Support/Arc Light/`:

| Folder / file   | What it holds                                         |
|-----------------|-------------------------------------------------------|
| `pg/`           | the database                                          |
| `app-data/`     | posters, previews, sprites, uploaded images           |
| `backups/`      | backups (choose another folder from the menu bar)     |
| `logs/`         | `server.log`, `postgres.log`                          |
| `settings.json` | library folder, API keys, port, generated secrets     |

## Build the app

On the Mac, from this folder:

```sh
npm install
npm run dist          # → out/Arc Light-<version>-arm64.dmg
```

`npm run dist` does three things:

1. Downloads Postgres and ffmpeg into `resources/`, once.
2. Builds the web app and the server into `staging/`.
3. Packages the app and its DMG.

Open the DMG and drag Arc Light to Applications. The app is unsigned, so open it the first
time with right-click → **Open**.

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
- **Quitting** (⌘Q or the menu bar) stops the server and then Postgres. Closing the window
  only hides it.
- **Discreet mode and passkey sign-in** use native Touch ID (`systemPreferences.promptTouchID`):
  - An unsigned app can't use WebAuthn passkeys.
  - The page gets a challenge from the server. The main process asks for a fingerprint and
    signs the challenge with a per-install key the page never sees.
  - See `apps/server/src/api/desktopUnlock.ts`.
  - You set Touch ID up once in **Settings → Privacy**, as you would a passkey.
