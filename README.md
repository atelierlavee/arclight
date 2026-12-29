# Arc Light

**A private, self-hosted organiser and player for an adult video collection.**
Point it at your video folders and it gives you a browsable library on top:
muses (the app's word for performers), studios, tags, collections and a
full-screen player. Use it on the same computer, or on a phone or TV over your
home wifi.

**Your files stay yours.** The library is opened read-only, nothing is
uploaded, and outside lookups (StashDB, ThePornDB) use your own keys and run
only when you ask. The one exception is renaming a file when you mark it done
in the Inbox, and only if you allow it (see [File names](#file-names)).

## Features

- **Organising.** New videos wait in an Inbox, where one **Sync** with StashDB
  fills in the title, date, tags, cover, muses, studio and chapters. Tags,
  ratings, favourites, notes (on videos and muses), fire marks, collections
  (manual or rule-based), series and albums.
- **Watching.** Hover previews, a seek bar with thumbnails and a "most
  watched" curve, chapters, subtitles, a queue, per-video picture settings
  (brightness, contrast, saturation), even volume across videos, a pause
  screen with the video's details, rating on the end card, and casting to
  Chromecast or AirPlay. Videos the browser can't play are converted on the
  fly. **Hide logo** crops a studio's corner watermark off while playing
  (found automatically; never blurred or stretched). **Your cut** skips the
  parts of a video you never want to see, and **Sharpen** (off by default)
  makes 480p and 720p videos look crisper full screen. Neither changes a file.
  **Scene reading** gives every video chapters where ThePornDB has none,
  named by position (learned from your videos that have ThePornDB chapters),
  a guess at its best part, from your fire marks and the sound, before
  you've watched it, and **Skip to the action**: a jump past the intro to
  first contact, or start there automatically.
- **Discovery.**
  - Muse and studio pages, and a feed of new scenes from who you follow,
    including ones on StashDB you don't have yet, all muses or one at a time.
  - A **taste engine** that learns from your ratings, o's, fire marks and
    rewatches, and picks for you: Made for tonight on Home (built around one
    muse), For you in Surprise me and Channels. "Not for me" teaches it.
    Set tonight's **mood** (Slow & sensual, Rough, Quickie, or your own) and
    picks follow it until 6 am; each mood learns separately.
  - The **library map**: every video on one zoomable map, similar scenes side
    by side in named regions. View it by your taste or by what you haven't
    explored.
  - Channels (your library as live TV), Moments and Best bits.
- **Local AI (optional, runs on your machine through Ollama).**
  - Search by meaning, and More like this by meaning.
  - **Ask** (Tab in ⌘K): questions about your library and StashDB, and
    actions like queueing, building a collection or setting a mood, always
    confirmed first. Tell it to remember something about you and it does, in
    every later chat.
  - **Visual search**: find photos and moments inside videos by what the
    picture shows ("in the shower", "black lingerie"). **More like this
    moment** (V in the player) goes from the frame on screen to ones like it
    in other videos, and **Find in video** from a photo to its moment.
  - It also sharpens the taste engine and the map. Everything works without
    it.
- **Privacy.**
  - Profiles with PINs, and locking with a password or Touch ID (Esc twice
    locks at once).
  - Discreet mode blurs every image (`Ctrl/Cmd + Shift + H`).
  - Private viewing records nothing.
  - A decoy password opens an empty library.
  - Playback pauses and mutes when headphones disconnect.
  - On the Mac app: blank in screen sharing and screenshots, pauses (and can
    lock) when the Mac sleeps, and thumbnails stay out of Spotlight.

## Running it

**On a Mac**, use the desktop app: it bundles everything, including the
database, and adds a menu bar panel and a panic shortcut. See
[desktop/README.md](desktop/README.md).

**Anywhere else**, with Docker:

```bash
git clone git@github.com:atelierlavee/arclight.git
cd arclight
make up
```

Open <http://localhost:3000>, create your account, and add your video folders
under **Settings → Library**. `make` lists the other commands. If port 3000 is
taken, use `APP_PORT=3001 make up`. For a phone or TV, turn on **Settings →
Server → Local network access**, which shows the address and a QR code.

### Configuration

Optional, in `docker/.env` (start from `.env.example`). Everything else is set
in the app under **Settings**.

| Variable | What it does | Default |
|---|---|---|
| `MEDIA_ROOT` | Your library, mounted read-only | `./media-placeholder` |
| `HOME_ROOT` | What the in-app folder picker can browse | your home folder |
| `LIBRARY_RW_SOURCE` | Your library folder, made writable so Mark done can rename files | — |
| `LIBRARY_RW_TARGET` | Where the app sees that folder (as in Settings → Library) | — |
| `BACKUP_DIR` | Where backups go | `../backups` |
| `STASHDB_API_KEY` | Turns on StashDB | — |
| `TPDB_API_KEY` | Turns on chapters from ThePornDB | — |
| `OLLAMA_URL` | Turns on local AI, e.g. `http://host.docker.internal:11434` | — |
| `AI_CHAT_MODEL` | Ask's model (any Ollama model with tool support) | `qwen3:4b-instruct-2507` |
| `AI_CHAT_THINK` | Let Ask reason first: `off`, `on` or `auto` | `off` |
| `AI_KEEP_ALIVE` | How long Ask's model stays loaded | `2m` |
| `AI_IMAGE_MODEL` | Visual search's CLIP model (changing it re-indexes) | `Xenova/clip-vit-base-patch32` |
| `WEBAUTHN_ORIGIN` | Addresses allowed to use Touch ID and passkeys | `http://localhost:5173,http://localhost:3000` |
| `LAN_HOST` | This machine's wifi address, for the phone link | detected by `make up` |

## File names

Name your files however you like; details come from StashDB or from you.
Moving or renaming a file keeps everything on it, because files are recognised
by their contents. Images in a folder become an album, and photos next to a
video become its gallery.

If the library folder is writable (`LIBRARY_RW_SOURCE` / `LIBRARY_RW_TARGET`),
**Mark done** in the Inbox renames the file to
`[Studio] Performer 1, Performer 2 - MM.DD.YYYY - Title`, which you can edit
first. **Sync library** (Settings → Library, or ⇧S) catches up on renames
missed while the drive was unplugged, and shows each one before it happens.

## Backups

**Settings → Server → Backup** saves the database and your uploaded images as
one `.tar.gz` file, with Restore beside it. Left out: your videos, Ask chats,
and the visual search index and the map, which rebuild themselves.

## More

- Keyboard shortcuts: `/help` in the app. How every feature works: `/guide`.
- [Architecture](docs/ARCHITECTURE.md), [Contributing](CONTRIBUTING.md),
  [Security](SECURITY.md), [Code of Conduct](CODE_OF_CONDUCT.md)

## License

Copyright 2026 atelierlavee. Licensed under the [Apache License 2.0](LICENSE).
If you share Arc Light or anything built from it, keep the [LICENSE](LICENSE)
and [NOTICE](NOTICE) files and the attribution.
