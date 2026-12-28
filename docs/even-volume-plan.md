# Plan: even volume

**Status:** queued (2026-12-28), not started. Planned and agreed with the owner;
build only when asked.

## Context
Studios master their sound very differently, so going from one video to the next often means reaching for the volume. Scene reading ([library/sceneReading.ts](../apps/server/src/library/sceneReading.ts)) already reads every video's sound once in the background, using `LoudnessMeter`, and stores its loudness as dBFS per fiftieth in `video_readings.loudness`. So even volume needs no new processing, only a gain worked out from data that already exists.

## What the user sees
- Every video plays at about the same loudness. Your own volume setting still works on top of it.
- A switch in the Playback group of Settings › Look: **Even volume** (on by default).
- Videos whose sound hasn't been read yet play as they are.
- Casting is unaffected, because the TV plays the file itself.

## How
1. **Server:**
   - A video's level is the energy mean of its loudest 70% of fiftieths, so silence and quiet intros don't drag it down.
   - Gain = target (−20 dBFS) − level, clamped to ±12 dB.
   - It's returned as `gainDb` with the media item detail, from [api/mediaItemDetail.ts](../apps/server/src/api/mediaItemDetail.ts).
   - A pure function `levelOf(loudness)` goes in sceneReading.ts.
2. **Web:**
   - A new `useEvenVolume(videoRef, gainDb, enabled)` hook routes the playing `<video>` through Web Audio. It creates the context once per element (MediaElementSource → GainNode), the same pattern as [components/cover/FocusCover.tsx](../apps/web/src/components/cover/FocusCover.tsx).
   - Gain is applied only in "playing" mode, and ramped over 0.2 s to avoid clicks.
   - The setting is stored in [lib/playerPrefs.ts](../apps/web/src/lib/playerPrefs.ts).
   - The switch goes in the Playback group of Settings › Look (shared with the pause screen and skip to the action).
3. **Docs:** a Guide entry, and the README Watching bullet.

## Verification
- **Unit tests:**
  - `levelOf`: silence ignored, clamping, null loudness → no gain.
  - The hook: gain set only while playing and enabled.
- **In the dev app,** comparing a quiet and a loud video:
  - The audio graph's gain matches `gainDb`.
  - The volume slider still works.
  - Turning the switch off restores the original level.
  - Picture-in-picture and full screen keep their sound.
