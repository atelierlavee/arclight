# Plan: skip to the action

**Status:** queued (2026-12-28), not started. Planned and agreed with the owner;
build only when asked.

## Context
Many scenes open with minutes of talking, story and arrival before anything
happens. The app already reads every video (scene reading, position chapters,
ThePornDB chapters), so it can know where the action starts. The user chose
**first sexual contact** as "the action": the first oral, handjob, licking or
position. Kissing, undressing and teasing count as setup and are skipped.

Moods for the taste engine is queued separately in [taste-moods-plan.md](taste-moods-plan.md).

## What the user sees
- **The button.** Press play on a video from the start (not resuming) and a pill shows at the bottom-left of the frame: **Skip to the action · 6:42**.
  - It stays up for the first ~15 seconds, then fades, like a streaming app's "Skip intro".
  - Tapping it jumps there.
  - It doesn't show when the action starts in the first minute, or when nothing was found.
- **A mark on the seek bar.** A small tick at the action point, so it can always be reached.
- **"Start at the action"** in Settings › Playback (off by default). When it's on, a video played from the start begins at the action. Resume and chapter jumps still win.
  - Channels and Play From Here follow the same setting.
- **Fixing it by hand.** The video's More menu gets "Action starts here", which saves the current time for that video and overrides any guess. "Clear" puts the guess back.

## How the action point is found (first that applies wins)
1. **Set by hand:** the per-video value from the More menu.
2. **ThePornDB chapters:** the first chapter whose title is contact, after normalising the words.
   - **Counts as contact:** blowjob, oral, deepthroat, handjob, licking, eating, cunnilingus, rimming, fingering, titjob, footjob, 69, or any position. Positions are recognised by reusing `normalisePosition` from [library/positionChapters.ts](../apps/server/src/library/positionChapters.ts).
   - **Counts as setup:** intro, talk, interview, story, arrival, kissing, undressing, striptease, tease, posing.
   - **A title in neither list** counts as contact only when everything before it is setup.
3. **The picture (learned from your library):** used for videos without ThePornDB chapters.
   - It uses the same per-moment frame vectors scene reading uses.
   - From your videos that do have ThePornDB chapters, it learns two centres: "setup" frames (frames inside setup chapters) and "contact" frames (frames inside contact chapters). This is the way position chapters learn positions.
   - A video's action point is the first stretch of 30 seconds or more where frames sit clearly closer to "contact".
   - It's only used after a self-check (leaving each video out) shows it lands within 60 seconds of the real ThePornDB start often enough. Otherwise this step stays off, the same way unsure positions aren't named.
4. **Read position chapters:** the first named position. It's later than first contact, but still past the talking.
5. **Otherwise:** no button.

**Accepted only** if the point is at least 60 seconds in, and no later than 60% of the video.

## Changes
**Server**
1. **Migration `0081_action_start.sql`**, with the schema in [db/schema.ts](../apps/server/src/db/schema.ts) and the meta journal:
   - `video_readings.action_start` (int, null) and `action_source` (text: tpdb | picture | position).
   - `media_items.action_start_manual` (int, null): set by hand, shared by all profiles.
2. **New file [library/actionStart.ts](../apps/server/src/library/actionStart.ts):**
   - The word lists and `actionFromChapters(markers)`.
   - `learnActionCentres()` and its self-check, built from TPDB-chaptered videos' frames.
   - `actionFromFrames(frames, centres)`.
   - Reuse `parseVector`/`unit`/`dot` from [library/sceneReading.ts](../apps/server/src/library/sceneReading.ts) by exporting them.
3. **[library/sceneReading.ts](../apps/server/src/library/sceneReading.ts):**
   - `runReadingPass` also stores `action_start`/`action_source` for each video it reads. It re-reads when the chapters or the frames key change.
   - It's pure arithmetic on stored vectors, so it runs under the same idle rules as today.
4. **[api/markers.ts](../apps/server/src/api/markers.ts):**
   - `GET /api/media-items/:id/markers` also returns `action: { start, source } | null`, choosing in the order above.
   - New `PUT /api/media-items/:id/action-start { seconds | null }`, for the owner and any editing profile, like Edit details.

**Web**
5. **[components/mediaDetail/usePlayerData.ts](../apps/web/src/components/mediaDetail/usePlayerData.ts):** expose `action` from the markers query.
6. **New file [components/mediaDetail/SkipToAction.tsx](../apps/web/src/components/mediaDetail/SkipToAction.tsx):**
   - The fading pill, in the player-controls pill style.
   - Shown only when playback began at 0 and the current time is before the action point.
7. **[useVideoPlayback.ts](../apps/web/src/components/mediaDetail/useVideoPlayback.ts):** when "Start at the action" is on and playback would start at 0, start at `action.start`. This sits after `startAt` and resume in the existing order.
8. **[SeekStrip](../apps/web/src/components/MediaPlayer.tsx):** a tick at the action point.
9. **Wiring and settings:**
   - **[MediaPlayer.tsx](../apps/web/src/components/MediaPlayer.tsx):** wires the pill and the tick.
   - **Video More menu:** gains "Action starts here" and "Clear".
   - **Settings › Playback:** a "Start at the action" switch, stored with the other player preferences in [lib/playerPrefs.ts](../apps/web/src/lib/playerPrefs.ts).
10. **Docs:**
    - A Guide entry in the player section.
    - A README Watching bullet: "skip to the action".
    - A "Skip to the action" section in docs/ARCHITECTURE.md next to Scene reading.

## Verification
- **Server unit tests:**
  - `actionFromChapters` across typical ThePornDB titles: Intro → Blowjob picks Blowjob, Kissing → Undressing → Cowgirl picks Cowgirl, an unknown first title isn't picked.
  - The 60-second and 60% limits.
  - `actionFromFrames` on synthetic vectors.
  - The order sources are chosen in, including manual overriding the rest.
  - The self-check switches the picture step off when it's too unreliable.
- **API tests:**
  - The markers endpoint returns `action`.
  - PUT sets and clears the manual point, and a profile without edit rights is refused.
- **Web tests:**
  - The pill shows only from the start and before the action point.
  - The auto-start setting respects resume and `startAt`.
- **Commands:** both typechecks (`tsc -p tsconfig.app.json` in apps/web) and both full test suites.
- **In the running dev app:**
  - Set an action point by hand on a dev video.
  - Play it from the start: the pill appears, jumps correctly and fades.
  - The tick shows on the seek bar.
  - Turn on "Start at the action": a new play starts there, and resume still resumes.
  - Clear it, and the pill goes away.
- **Tuning on the Mac,** where the real library and its ThePornDB chapters are:
  - Check the self-check numbers.
  - Spot-check about 10 videos.
- **Commit to main** in two steps (server, web), and update the README.
