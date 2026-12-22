# Arc Light

**Arc Light is a self-hosted, private organiser and player for an adult video
collection.** You run it on your own computer with Docker, point it at your
video folders, and it gives you a browsable library on top: performers,
studios, categories, collections and a full-screen player. You can use it on
the same machine, or on a phone or TV over your home wifi.

**Your files stay where they are.** Arc Light opens your library read-only and
never moves, renames or uploads anything. Outside lookups (StashDB and
ThePornDB) are optional, use your own API keys, and run only when you ask.

## Features

- **Organising.** Scans the folders you choose. New videos wait in an Inbox,
  where one **Sync** with StashDB fills in everything connected to the scene:
  title, date, details, cover and tags, the performers with their photos and
  profiles, the studio with its network, and the scene's chapters from
  ThePornDB. The match is remembered, so re-syncing is one click, and a video
  marked done too early can be moved back to the Inbox. Nothing is read from file names, so name your files
  however you like and rename them whenever you want.
- **Your library, your way.** Tags, ratings, favourites, notes, fire marks,
  collections (manual or rule-based), categories, series and albums.
- **Watching.** A full-page player with hover previews, a seek bar with
  thumbnails and a "most watched" curve, subtitles, a queue, and a contact
  sheet of the whole video. Chapters from ThePornDB appear as a row of frames
  that follows playback, and an X-Ray strip shows who's in the scene. Optional
  ambient light tints the page with the picture's colours. Scroll down and the
  now-playing controls move into the top bar. Casts to Chromecast or AirPlay.
- **Discovery.** Performer and studio pages, a feed of new videos from who you
  follow (plus their new scenes on StashDB that you don't have yet), Best bits
  (your favourite chapters and most replayed moments, played hands-free), and
  personal stats. A **taste engine** learns what each profile goes for from
  ratings, o's, fire marks, finishes and rewatches (and, with local AI, what's
  on screen when you mark it) and picks for you: a Made for tonight row on
  Home with a reason on each, a For you choice in Surprise me, a For you
  channel, and More like this nudged towards your taste. "Not for me" teaches
  it; Settings shows what it learned and can start it over.
- **Local AI (optional).** With Ollama running on the same machine, search
  finds videos by what they're about, not only their words, and **Ask** (Tab
  in ⌘K) answers questions about your library, your history and StashDB, and
  offers to do things for you: add to Watch Later, queue, follow, build a
  collection. Nothing changes until you confirm, and nothing leaves the
  machine. Chats are saved per profile, never under private viewing, left out
  of backups, and deleted after 30 days unless you choose otherwise.
  **Visual search** finds photos and moments inside videos by what the picture
  shows ("in the shower", "black lingerie", a performer's name plus a place):
  ⌘K lists them, a moment opens the video at that second, and the photo viewer
  offers More like this. A small image model (CLIP, downloaded once) indexes
  the library in the background, only while nothing is playing.
- **Privacy.** Profiles with their own PINs, lock on open with a password or
  Touch ID, and a discreet mode that blurs every image instantly
  (`Ctrl/Cmd + Shift + H`). An optional decoy password signs in to an empty
  library with your name on it, for when someone makes you open the app. Esc twice locks the app at once, it can lock itself when left
  alone, and private viewing records nothing you watch.

## Running it

You need Docker.

```bash
git clone git@github.com:atelierlavee/arclight.git
cd arclight
make up
```

Open <http://localhost:3000>, create your account, then add your video folders
under **Settings → Library**. Run `make` on its own to see the other commands.
If port 3000 is taken, use `APP_PORT=3001 make up`.

### Configuration

These settings are optional and go in `docker/.env` (copy `.env.example` to
start):

| Variable | What it does | Default |
|---|---|---|
| `MEDIA_ROOT` | Your library, mounted read-only | `./media-placeholder` |
| `HOME_ROOT` | What the in-app folder picker can browse | your home folder |
| `LIBRARY_RW_SOURCE` | Your library folder on this machine, made writable so the Inbox can rename files on Mark done | — |
| `LIBRARY_RW_TARGET` | Where the app sees that folder, as shown in Settings → Library (e.g. `/host/home/Downloads`) | — |
| `BACKUP_DIR` | Where backups are written and restores are read from | `../backups` |
| `STASHDB_API_KEY` | Turns on StashDB lookups | — |
| `TPDB_API_KEY` | Turns on chapters from ThePornDB | — |
| `OLLAMA_URL` | Turns on local AI through Ollama, e.g. `http://host.docker.internal:11434`. In the Mac app, use the menu bar's **Local AI (Ollama)** instead | — |
| `AI_CHAT_MODEL` | The model behind Ask; any Ollama model with tool support | `qwen3:4b-instruct-2507` |
| `AI_CHAT_THINK` | Whether Ask's model reasons first: `off`, `on`, or `auto` (only for actions and complex questions) | `off` |
| `AI_KEEP_ALIVE` | How long the chat model stays loaded after an answer | `2m` |
| `AI_IMAGE_MODEL` | The image model behind visual search: a CLIP model on Hugging Face with ONNX weights. Changing it re-indexes the library | `Xenova/clip-vit-base-patch32` |
| `WEBAUTHN_ORIGIN` | Addresses allowed to use Touch ID and passkeys | `http://localhost:5173,http://localhost:3000` |
| `LAN_HOST` | This machine's wifi address, used for the phone link | detected by `make up` |

Everything else is set in the app under **Settings**. To use a phone or TV,
turn on **Settings → Server → Local network access**, which shows the address
and a QR code.

## File names

File names don't matter. A new video starts with its file name, tidied up, as
its title; everything else comes from the StashDB lookup in the Inbox or from
you. Renaming or moving a file inside your library keeps everything on it,
because files are recognised by their contents.

When you mark a video done in the Inbox, its file is renamed to the name in
the **File name** field. That name starts as
`[Studio] Performer 1, Performer 2 - MM.DD.YYYY - Title`, built from the
video's details, and you can edit it first. The file stays in its folder, and
subtitles beside it are renamed with it. This needs the library folder to be
writable (`LIBRARY_RW_SOURCE` and `LIBRARY_RW_TARGET`). Until it is, Mark done
reports that the file can't be renamed and the video stays in the Inbox. A
video with no studio keeps its name.

With the drive unplugged, Mark done still approves the video and leaves the
rename for later. **Sync library** (Settings → Library, or ⇧S) renames every
approved video whose name on disk no longer matches its details, whether it
was approved offline, edited since, or approved before renaming existed. It
lists the renames first, old name over new, and you can keep any of them as
they are; a kept name, like one typed in the Inbox, stands until that video's
title, studio, date or cast change. Then it scans as before. Images in a folder become a photo album, and photos next to a video
become its gallery.

## Formats

**Arc Light plays browser-compatible videos directly.** When a video's
container or codec is not browser-compatible, playback is transcoded on demand
with FFmpeg. It encodes the segments the player requests, so seeking doesn't
wait for a full-file conversion. The original files stay untouched; temporary
segments are capped per playback session and removed when playback ends, the
tab is closed, or the session expires.

The check looks at the video codec, the container and the audio codec. Videos
scanned before Arc Light recorded audio codecs are checked the first time
they're opened, and all of them on the next scan, so ordinary MP4s play
directly instead of being transcoded.

## Backups

**Settings → Server → Backup** saves the database and your uploaded images as
one `.tar.gz` file. Restore sits next to each backup. It takes a snapshot of
the current library first, and changes nothing if the restore fails. Your
videos and `docker/.env` aren't included in backups.

## More

- Keyboard shortcuts are listed in the app at `/help`.
- [Architecture](docs/ARCHITECTURE.md): how the code is put together.
- [Contributing](CONTRIBUTING.md): setup, conventions, tests and pull requests.
- [Security](SECURITY.md): the security model and how to report a problem.
- [Code of Conduct](CODE_OF_CONDUCT.md)

## License

Copyright 2026 atelierlavee. Licensed under the [Apache License 2.0](LICENSE).
If you share Arc Light or anything built from it, you must keep the
[LICENSE](LICENSE) and [NOTICE](NOTICE) files and the attribution.
