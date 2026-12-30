# Arc Light architecture

How the code is put together. For what the app does, see the
[README](../README.md). For how to set up, test and submit a change, see
[CONTRIBUTING.md](../CONTRIBUTING.md).

## Overview

Arc Light is a TypeScript monorepo with two apps. A **Fastify API server**
(which also serves the built web app) and a **PostgreSQL** database run as two
Docker containers. The user's video folders are mounted into the server
read-only.

```mermaid
flowchart TB
    browser["Browser<br/>desktop · phone · TV"]
    tv["Chromecast / AirPlay"]

    subgraph app["app container"]
        web["React web app<br/>(built static files)"]
        subgraph api["Fastify API server · Node 22"]
            auth["auth<br/>sessions · passkeys · profiles · decoy"]
            scanner["scanner<br/>walk → hash → classify → import"]
            media["media<br/>posters · previews · sprites · streaming"]
            metadata["metadata<br/>ffprobe · EXIF · StashDB · TPDB"]
            library["library<br/>visibility · categories · following"]
            backup["backup<br/>dump · verify · restore"]
        end
        ffmpeg["ffmpeg · ffprobe · sharp"]
        cache[("app data<br/>posters · previews · uploads")]
    end

    db[("db container<br/>PostgreSQL 17")]
    files[("Video folders<br/>read-only")]
    ext["StashDB · ThePornDB<br/>(optional)"]

    browser -->|HTTP :3000| web
    browser -->|REST /api| auth
    tv -->|signed 6-hour link| media
    auth --> library
    scanner --> files
    scanner --> metadata
    media --> files
    media --> ffmpeg
    media --> cache
    metadata --> ext
    api -->|SQL via Drizzle| db
    backup --> db
```

## Repository layout

```
apps/
  server/
    src/app.ts          Entry point: migrations, seeding, schedules, listen
    src/buildApp.ts     Builds the Fastify app and registers every route
    src/api/            HTTP routes, one file per feature (xxxRoutes(app))
    src/auth/           Guard, sessions, passwords, passkeys, profiles, decoy, cast links
    src/scanner/        Folder walk, hashing, starting titles, scan schedule
    src/media/          Posters, previews, seek sprites, thumbnails, streaming, subtitles
    src/metadata/       ffprobe, photo EXIF, StashDB and ThePornDB clients
    src/library/        Visibility rules, categories, following, affinity, cleanup
    src/collections/    Rule compiler for smart collections
    src/backup/         Create, verify, restore, schedule
    src/activity/       Activity log
    src/net/            Local network guard
    src/db/             Drizzle schema, migrations, seed data
    src/test/           Test harness and fixtures
  web/
    src/main.tsx        Entry point
    src/router.tsx      Every route (TanStack Router)
    src/pages/          One component per page
    src/components/     Shared UI: player, grids, cards, editors, settings sections
    src/lib/            API hooks (*Api.ts), query keys, and pure logic with tests
docker/                 docker-compose.yml (production), docker-compose.dev.yml (overrides)
scripts/                Icon generation, restore helper
```

## Startup

`src/app.ts` does everything that changes state on boot, in this order:

1. Warns if a previous restore didn't finish.
2. Runs database migrations.
3. Seeds default data and categories.
4. Deletes expired sessions.
5. Marks any scan that was running when the process stopped as failed.
6. Starts the scan schedule and the backup schedule.
7. Builds the app (`buildApp.ts`) and listens on port 3000.

`buildApp.ts` only wires up routes. That's why tests can build the same server
without a schedule or seed running underneath them.

Any uncaught error logs the cause and exits the process. Docker's
`restart: unless-stopped` brings it back clean.

## How a request is handled

```
request
  → LAN guard      refuses requests from other devices unless local network access is on
  → auth guard     needs a session, except for PUBLIC_API_PATHS
                   refuses state-changing requests from untrusted origins
                   allows cast streams with a valid signed token
  → profile        attaches the current user and profile to the request
  → owner check    refuses OWNER_ONLY_ROUTES for non-owner profiles
  → route handler  filters by profile and visibility, then queries Drizzle
```

- **Sessions** are stored on the server and sent as an HTTP-only, SameSite=Lax
  cookie.
- **Touch ID and passkeys** use WebAuthn (SimpleWebAuthn). Allowed origins
  come from `WEBAUTHN_ORIGIN`. The same list decides which origins may send
  state-changing requests.
- **The route lists are fixed and tested.** `PUBLIC_API_PATHS` lives in
  `auth/guard.ts`, and `OWNER_ONLY_ROUTES` and `PROFILE_ROUTES` live in
  `auth/ownerRoutes.ts`. Tests check that every route is accounted for, so
  adding one is always a deliberate decision.
- **The LAN guard decides from the address the client typed (the Host
  header), not from its IP.** Under Docker, every request arrives from the
  bridge gateway. It's a convenience gate, not a security boundary.

## Visibility

Every query that returns media goes through `library/visibility.ts`. An item
is hidden when any of these is true:

| Reason | Where it comes from |
|---|---|
| Its folder is no longer scanned | `media_items.in_scope` is false |
| Its file is gone from disk | `media_items.missing_since` is set |
| It's a video still waiting in the Inbox | `media_items.triaged_at` is empty |
| The session signed in with the decoy password | `profiles.is_decoy` — the decoy sees nothing (`notDecoy`) |

Lists use `visibleItems(profileId)`. Routes that look up a single item use
`itemReachable(request, id)` (or `decoyGate(request)` in their own query) and
return 404 when it's false, so a hidden item can't be told apart from one that
doesn't exist. `api/decoy.test.ts` checks the decoy rule on every route the
decoy can reach and in the helpers themselves.

Missing items aren't deleted. They keep their tags, performers and history,
and come back if the file reappears with the same hash. The missing-videos
manager is the one screen that asks for them directly.

## Scanning

`scanner/pipeline.ts`, started from the Rescan button or by
`scanner/schedule.ts`:

1. Creates a `scan_jobs` row (running → completed or failed).
2. Walks each library root (`walk.ts`).
3. Hashes each file's contents (`hash.ts`). A known hash at a new path is a
   moved or renamed file, so the existing item keeps its data.
4. Gives a new item a starting title: its file name, tidied (`classify.ts`).
   Nothing else is read from names or folders; details come from the StashDB
   lookup or from you, and a rename or move only updates the path.
5. Probes the video with ffprobe for duration and streams.
6. Adds new items to the Inbox (not yet triaged).
7. Sets `missing_since` on items whose files weren't found.
8. Generates poster frames and preview clips with ffmpeg.

Only one scan runs at a time. **Fields the scanner fills in track where their
value came from** (`title_source`, `series_source` and others). Once a user
edits a field, the scanner stops overwriting it.

## Media and playback

- **Direct streaming** (`media/streamer.ts`) serves browser-compatible files
  from disk with HTTP range requests (`206 Partial Content`).
- **On-demand playback** (`media/transcode.ts`) starts FFmpeg for videos whose
  container, video codec or audio codec is not browser-compatible. It
  advertises a full HLS VOD playlist and encodes each four-second segment only
  when requested, so seeking can jump directly to an ungenerated segment.
  Segments are written to a temporary directory, served only to the profile
  that started the session, and cached up to 256 MiB per session. Idle sessions
  expire after ten minutes; stale directories are swept at startup and
  periodically. At most two sessions and two FFmpeg encoders run concurrently;
  when both slots are taken, a profile's new session replaces its own oldest
  one rather than failing. The player ends its session when the video changes
  or the tab closes. The source library remains read-only.
- **Audio codec backfill** (`media/audioCodecBackfill.ts`): the compatibility
  check needs the audio codec, which older scans didn't record. A video missing
  it is probed once, the first time it's opened and for every video on the next
  scan. "Unknown, so transcode" is kept only for when ffprobe can't read the
  file.
- **Generated files** live in `APP_DATA_DIR`: poster frames, hover preview
  clips, seek-bar sprite sheets (`scrubSprite.ts`), thumbnails, and full-size
  frames at a given second (`chapterFrame.ts`, served at
  `/api/media-items/:id/frame.jpg?t=`) for chapter tiles and the contact sheet.
  They're a cache, left out of backups and rebuilt when needed.
- **Uploads** (performer images, custom covers) also live in `APP_DATA_DIR`,
  and *are* included in backups.
- **Subtitles** are `.srt` or `.vtt` files placed next to the video.
- **Casting** (`auth/castTokens.ts`) signs a URL with an HMAC for one item. It
  expires after six hours, so a TV can stream that one video without a
  session.

## Outside services

Both are off unless their API key is set, and both run only when the user asks.

- **StashDB** (`metadata/stashdb.ts`): cast, studio, tags and descriptions.
- **ThePornDB** (`metadata/tpdb.ts`): chapters, shown as a row of frames on
  the watch page and as marks on the seek bar.
  Only the video's studio, release date and title are sent. The match is
  stored on the item (`tpdb_scene_id`, `tpdb_checked_at`), so each video is
  looked up only once.

## Taste engine

`library/taste.ts`, routes in `api/taste.ts`. Per profile, nothing new stored
but "Not for me" (`profile_taste_dismissals`) and the reset time
(`profile_taste`). Each video you did something with gets a weight: rating
(undated, never fades), o's, fire marks, finishes and plays, heat-map replays,
a small minus for bailing early; behaviour fades with a 120-day half-life and
only counts after the last reset. Every visible video is then scored on three
parts, each turned into a percentile before blending: people (muse, studio and
rarity-weighted tag affinity), meaning (text vectors against the weighted
centre of what you like) and picture (frame vectors against what was on screen
at your fire marks). Vector parts drop out when pgvector or the vectors are
missing. The model is cached per profile and rebuilt when a cheap signature of
its inputs changes. It feeds Home's Made for tonight, Surprise me's For you,
the For you channel, and a nudge of up to about three places in More like
this. Under three clearly liked videos it reports `ready: false` and every
surface stays as it was. The decoy gets empty answers.

## Getting the library ready

`library/getReady.ts` runs the slow reading of every video, one job after
another: the visual index, scene reading, logo detection. It starts when a
scan ends (so Sync library sets it off), two minutes after boot or a change,
every 20 minutes, and a minute after a stop. A job stops when `busyReason()`
says so and keeps what it finished. `GET /api/scan/latest` carries `ready`
(steps with done and total, `working`, `paused`), which the top bar, Settings ›
Library and the menu bar panel show. On the Mac app the server also sends
`{ type: "ready", active }` over IPC (`REPORT_READY=1`), so quitting asks first.

## Scene reading

`library/sceneReading.ts`, stored in `video_readings` (left out of backups).
A pass runs after the visual index (see above) and stops with it.

- **Chapters**: from a video's frame vectors (`video_frame_embeddings`). A new
  piece starts where a frame is unlike the piece so far (cosine < 0.82);
  pieces shorter than 40 s (or a thirtieth of the video) fold into the more
  alike neighbour, alike neighbours merge, at most ten. One piece is no
  chapters. Chapters are named by position (below), never by place; where no
  position is recognised the cut pieces stay unnamed ("Part N"). Re-read when
  the frames change (`frames_key`) or the position check does
  (`positions_key`). `/markers` serves them, with negative ids, only when
  ThePornDB has none (`source: "read"`), so the chapter row, `[`/`]`, seek
  labels and chapter favourites need nothing new.
- **Heat**: loudness per fiftieth, from one niced ffmpeg read of the sound at
  4 kHz mono (killed if the machine gets busy; a missing drive is retried),
  works without local AI. `/heatmap` adds `predicted` (0–100) while the
  profile has no real replays: frames against the centre of the frames at the
  profile's 40 newest fire marks (since a taste reset; needs three), blended
  0.6/0.4 with loudness, each spread between its own percentiles. The seek bar
  draws it dashed and Best part becomes Likely best part.

### Position chapters

`library/positionChapters.ts`; the self-check's result in `position_checks` (left out of backups).

- **Examples**: videos with ThePornDB markers and indexed frames. Titles map
  to positions by their sorted words, word aliases (Spooning → Spoon, Riding
  → Cowgirl) and an allowed list; acts (Blowjob, Facial, Anal…) and "Sex"
  are not labels, and their frames are left out. Frames within 5 s of a
  marker's edge, or inside two positions, are skipped. A marker with no end
  runs to the next one, capped at its position's median ended length (300 s
  without three of them). A position needs 40 frames from 5 videos.
- **Vote**: in memory, not through HNSW (labelled frames are ~1% of the frame
  table, which HNSW's post-filtering would starve). The 20 most similar
  examples from other videos vote, weighted `exp(20·(sim − top))`; a frame
  takes a position at ≥ 60% of the weight, if the position is recognised. A
  lone disagreeing frame takes its neighbours' answer; runs under 30 s fold
  into the longer neighbour; unrecognised stretches are cut by
  `cutChapters` and left unnamed.
- **Self-check**: each example frame predicted with its video left out, and
  with its studio left out (videos without one stand alone). A position is
  recognised at ≥ 0.7 precision in both, over ≥ 10 confident guesses.
  Needs 30 chaptered, indexed videos; redone weekly or when they grow by a
  tenth, during a reading pass. A new check changes `positions_key`, so
  every reading is redone. `GET /api/ai/positions` reports it for Settings ›
  Library. The visual index indexes chaptered videos first.

## Library map

`library/map.ts`, routes in `api/map.ts`, page `/map` drawn on a canvas
(`web/src/components/map/`). One shared layout for the whole library in
`map_points`, `map_clusters` and `map_meta` (migration 0077, left out of
backups because it can be redrawn). Each video's fingerprint is its text
vector joined to the average of its frame vectors when most videos have them
(`source: "vectors"`), otherwise its tags (idf-weighted), muses and studio
hashed into 256 numbers (`source: "details"`); a tiny fixed per-video jitter
keeps identical fingerprints together. UMAP (`umap-js`, cosine, seeded) lays
them out in 2-D, k-means++ cuts regions (about √(n/4), at most 24), each named
from its most telling tags, or by the local model when Ollama is on. Names the
owner gives are kept across redraws when a region keeps at least half its
members. A background pass (first after 3 minutes, then every 30, never while
something plays) places newcomers beside their five nearest neighbours and
redraws everything when newcomers pass 15% of the map, when it is over a week
old, or when vectors arrive for a details-only map. Points, watched state and
taste are filtered and computed per profile on read; the decoy sees no map.

## Local AI

Off unless `OLLAMA_URL` is set; every model runs in Ollama on the same machine
(`ai/ollama.ts`), so nothing leaves it.

- **Embeddings** (`ai/embedQueue.ts`, `ai/semanticSearch.ts`): one vector per
  library video, from `nomic-embed-text`, kept current in the background. They
  power search by meaning in ⌘K and More like this. They need pgvector in
  Postgres: migrations 0072–0073 create it only where it's installed, and
  `ai/vectorStore.ts` checks at boot (creating the table if pgvector arrived
  later). Without it the app still starts, and every vector feature checks
  `vectorsReady()` and stays off; Ask keeps working, minus matching by meaning.
- **Ask** (`ai/ask/`, `api/ai.ts`): a chat in ⌘K beside Search. A question
  goes to `POST /api/ai/ask`; the agent (`ai/ask/agent.ts`) gives the chat
  model five tools (`ai/ask/tools.ts`) and runs the ones it asks for, at most
  four rounds. Two rules hold it together:
  - **The model only reads.** Tools call the app's own routes in-process
    (`app.inject`) with the asker's session cookie, so the guard, visibility,
    profile scoping and owner-only rules apply exactly as for the pages.
    Names are matched to real performers, tags and studios first
    (`ai/ask/names.ts`), and counting and sorting happen in the tools.
  - **Changes are only suggested.** `suggest_action` checks an action and
    returns it; the web client shows it as a card and, on Confirm, runs it
    through the same call its own button would.
  What it remembers about a profile (`ask_memories`, `ai/ask/memories.ts`, at
  most ten short lines) goes into the system prompt of every chat. The model
  can only suggest one; a person saves it, on the card or in Settings. The
  decoy has none, and unlike chats they are in backups.
  The rows under an answer are videos a tool actually returned, never parsed
  from the model's text. Chats are saved per profile (`ai_chats`,
  `ai_chat_messages`), never for the decoy or under private viewing, pruned
  daily after the profile's Keep chats choice, and left out of backups.
- **Visual search** (`ai/clip.ts`, `ai/imageQueue.ts`, `ai/visualSearch.ts`):
  CLIP, run inside the server (onnxruntime), puts pictures and words on one
  map. The queue embeds each photo's thumbnail and each video's seek-bar
  sprite frames (one every ~10 s, near-identical runs kept once), and stops
  whenever `ai/busy.ts` says the machine is needed: a video playing, Ask
  answering, or on macOS a battery under 20%. With the Mac in use or on
  battery it rests between pieces for as long as each took (`easeOff`), as
  do scene reading and logo detection. `visual_index` records what's done. A search splits off performer names first (CLIP
  doesn't know faces) and ranks only their photos and videos by the rest of
  the words. The model loads on first use and unloads after five idle
  minutes. The vector tables need pgvector, like the embeddings, and are
  left out of backups. Two more searches start from a picture instead of
  words: **More like this moment** (`/api/media-items/:id/similar-moments`)
  embeds the exact frame on screen, since indexed ones can be over half a
  minute apart, and falls back to the nearest of those when the file can't be
  read; **Find in video** (`/api/photos/:id/moment`, and
  `/matching-photos` the other way) looks only in the videos that share the
  photo's album, then around the best frame for a closer one.
- **Sized for an 8 GB Mac.** The default chat model is a 4B instruct model,
  unloaded two minutes after the last answer (`AI_KEEP_ALIVE`), with only the
  last four turns sent back. Any Ollama model with tool support can replace
  it through `AI_CHAT_MODEL`, with no code change.

## In the player

- **Your cut** (`api/cuts.ts`, web `lib/cuts.ts` and `mediaDetail/useCuts.ts`):
  parts a profile skips. The server keeps a video's cuts from overlapping, so
  every change returns the whole list. The player checks on each animation
  frame, plus the video's own time events for hidden windows. Best bits,
  Moments and the hot hover previews leave cut parts out (`library/cuts.ts`).
- **Sharpen** (`lib/sharpen/`, `mediaDetail/SharpenCanvas.tsx`): a WebGL 2
  canvas over the `<video>`, drawn once per frame through
  `requestVideoFrameCallback`: clean up compression blocks, enlarge along
  edges, sharpen (the last two adapted from AMD FSR 1, see `NOTICE`). It also
  does the colour conversion the browser does for a `<video>` but not for a
  frame it hands over. The video plays on underneath, so any failure just
  shows the original. Rules for when it applies are in `lib/sharpen/when.ts`,
  its strength is `SHARPNESS_STOPS` in `lib/sharpen/shaders.ts`.
- The player stays mounted from one `/watch/…` page to the next (`AppShell`
  gives them one key), so fullscreen, the queue and a run of similar moments
  carry on through the change.

## Data model

The main tables. The library data is shared. Per-profile tables keep each
person's ratings, history and follows separate.

```mermaid
erDiagram
    users ||--o{ profiles : owns
    libraries ||--o{ media_items : contains
    media_items ||--o{ media_files : "stored as"
    media_items }o--o{ performers : features
    media_items }o--|| studios : "released by"
    media_items }o--o{ tags : tagged
    media_items }o--o{ collections : "grouped in"
    profiles ||--o{ profile_item_state : "ratings · favourites · history"
    profile_item_state }o--|| media_items : about
```

**Shared library tables:** `libraries`, `library_roots`, `media_items`,
`media_files`, `media_item_types`, `performers`, `studios`, `tags`,
`tag_parents`, `series`, `collections`, `collection_items`, `categories`,
`albums`, `media_item_markers`, `scan_jobs`, `activity_events`,
`app_settings`.

**Account tables:** `users`, `sessions`, `webauthn_credentials`, `profiles`.

**Per-profile tables:** `profile_item_state`, `profile_performer_state`,
`profile_studio_state`, `profile_settings`, `playback_states`, `watch_log`,
`playback_heatmap`, `fire_marks`, `profile_cuts`, `o_events`.

The schema lives in `apps/server/src/db/schema.ts`. Migrations are SQL files in
`src/db/migrations/`, generated by drizzle-kit and applied on boot.

## Backups

- **What's included.** `backup/create.ts` writes one `.tar.gz` file holding a
  `pg_dump` of the whole database plus the uploads folder.
- **When it runs.** On a schedule (`backup/schedule.ts`), and on demand from
  Settings.
- **Checking a backup.** `verify.ts` checks an archive before you rely on it.
- **Restoring.** `restore.ts` first takes a safety backup. It then writes a
  marker file and applies the dump in one transaction. Finally it swaps in the
  uploads and deletes the marker. If the marker is still there on the next
  boot, the restore didn't finish, and the server warns about it.
- **Version check.** Archives from a newer version of Arc Light are refused.
- **Paths.** Backups go to `BACKUP_DIR`, which is the only writable bind mount
  on the host.

## Web app

- **Routing:** TanStack Router, defined in `src/router.tsx`.
- **Data:** TanStack Query. Each feature has a `src/lib/xxxApi.ts` with its
  query and mutation hooks. Query keys come from `lib/queryKeys.ts`, so
  invalidation stays consistent.
- **Long lists** use TanStack Virtual.
- **Styling:** Tailwind CSS 4. Appearance settings sync per profile.
- **Privacy in the UI:** discreet mode blurs images, and lock-on-open shows a
  gate before anything loads. These are visual protections. The server is what
  enforces privacy.
- **Phones:** the web app is the mobile app, so layouts are responsive.

## Tech stack

| Layer | Technology |
|---|---|
| Server | Node 22, TypeScript, Fastify 5, Drizzle ORM, PostgreSQL 17 |
| Web | React 19, Vite, TanStack Router, Query and Virtual, Tailwind CSS 4 |
| Media | ffmpeg / ffprobe, sharp, exifr |
| Auth | Server-side sessions, SimpleWebAuthn |
| Testing | Vitest, Testing Library, real PostgreSQL for server tests |
| Lint | oxlint (web) |
| Packaging | Docker Compose, wrapped by a Makefile |
| CI | GitHub Actions: web build, lint and test; server type-check and test; Docker build |

## Key decisions

| Decision | Why |
|---|---|
| Library mounted read-only | The user's files are the source of truth. The app can't damage them. |
| Direct play plus on-demand transcode | Compatible files stay cheap to play; unsupported containers/codecs can be converted without changing originals. |
| Content hashing | Moving or renaming files doesn't lose ratings, tags or history. |
| Server-side visibility | Hidden items are filtered before they reach the browser, not just hidden in the UI. |
| Fixed, tested route lists | A new route can't become public or open to every profile by accident. |
| Real Postgres in tests | Production bugs here were ones a mock would have missed. |
| One account, many profiles | Built for one household, not as a multi-user service. |
