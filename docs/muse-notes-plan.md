# Plan: muse notes

**Status:** queued (2026-12-28), not started. Planned and agreed with the owner;
build only when asked.

**Note:** this brings back a removed feature. Performer notes were added in
d5a377e and removed on 2026-12-18 in 6f06d24 ("remove overlapping features").
The owner asked for them again on 2026-12-28. The `profile_performer_state.note`
column was never dropped, so there is no migration.

## Context
Each video can have a private note, but a muse can't. A note on her page is a
place for what you like about her, favourite scenes, or what to look for next.
It's private to the profile and searchable.

## What the user sees
- **On a muse's page,** in the About section: "Add a private note". It's the same collapsed button and auto-saving box as on a video ([NoteEditor.tsx](../apps/web/src/components/NoteEditor.tsx), which already mentions performers).
- **Each profile has its own note.** Profiles in the same app never see each other's.
- **⌘K search matches note text,** so a search for something you wrote finds her.
- **Activity records** "Note on Name updated" or "cleared", like video notes.
- **Backups** already include it, because it lives in `profile_performer_state`.

## Changes
1. **Server, in [api/performers.ts](../apps/server/src/api/performers.ts):**
   - `GET /api/performers/:id` returns this profile's `note`.
   - `PUT /api/performers/:id/note { note }` validates with `parseNote` and stores it with an upsert into `profile_performer_state`. `parseNote` is in [library/profileState.ts](../apps/server/src/library/profileState.ts) and already shared with video notes.
   - It logs activity the way the video note route in [api/mediaItemEdit.ts](../apps/server/src/api/mediaItemEdit.ts) does.
2. **Search:** the ⌘K performer search also matches `note ilike`, for this profile only, mirroring the video note matcher in profileState.ts.
3. **Web:**
   - `savePerformerNote` in [lib/performerApi.ts](../apps/web/src/lib/performerApi.ts).
   - `NoteEditor` in the performer page's About section ([pages/PerformerPage.tsx](../apps/web/src/pages/PerformerPage.tsx)).
4. **Guide:** one line under muse pages.

## Verification
- **Server tests:** extend [api/notes.test.ts](../apps/server/src/api/notes.test.ts), which has video-note tests.
  - Set, clear and length limit.
  - Per-profile isolation.
  - The decoy profile sees nothing.
  - The search match.
- **Web test:** the editor shows the note and saves on blur.
- **In the dev app:** add a note, reload, find her from ⌘K by a word in it, and clear it.
