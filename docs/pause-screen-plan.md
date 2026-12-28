# Plan: pause screen

**Status:** queued (2026-12-28), not started. Planned and agreed with the owner;
build only when asked.

## Context
When you pause today, the frame freezes with the controls over it. The owner
wants a streaming-app style pause screen, as in Netflix's "You're watching":
the video dims and the title, details and description show, so a pause tells
you what you're watching and how much is left.

## What the user sees
- **When it appears:** after about 3 seconds paused, during real playback in the full player. It never shows in the mini player or the preview.
- **The dimming:** the frame dims behind a dark fade from the left.
- **What it shows,** in the landing-page voice for the small label and plain facts below it:
  - "You're watching".
  - The **title**, large.
  - **Studio · release date · duration**, and "24 min left".
  - The **muses** in the scene.
  - The current **chapter**, if there is one.
  - The **description**, clamped to 3–4 lines.
- **How it hides:** any mouse movement, tap or key brings back the controls; Play hides it at once.
- **When it's off:**
  - **In discreet mode**, it never shows, so no large title is on screen.
  - **By choice**, with "Show details when paused" (on by default), stored with the player preferences in [lib/playerPrefs.ts](../apps/web/src/lib/playerPrefs.ts).

## Changes
1. **New file [components/mediaDetail/PauseScreen.tsx](../apps/web/src/components/mediaDetail/PauseScreen.tsx):**
   - The overlay.
   - Its props come from the `MediaItemDetail` the player already has: `title`, `studio`, `releaseDate`, `durationSeconds`, `performers`, `description`. It also takes the current time, and the current chapter from the markers already loaded for the seek bar.
2. **[components/MediaPlayer.tsx](../apps/web/src/components/MediaPlayer.tsx):**
   - Track "paused for 3 s" from the existing play/pause sync (`setVideoPlaying`).
   - Mount PauseScreen over the player area, beneath the controls.
   - Hide it on `revealPlayerControls`, on play, and in mini, discreet or casting.
3. **Settings:** the switch, in the Playback group of Settings › Look (shared with even volume and skip to the action).
4. **Guide:** one line in the player section.

## Verification
- **Unit tests:**
  - Shows after 3 s paused, and not before.
  - Hidden on play and on mouse move.
  - Never in mini, discreet or with the setting off.
  - The "min left" maths.
- **In the dev app:** pause a synced video, and the title, details, muses, chapter and description show over a dimmed frame. Move the mouse to hide it, and press play to dismiss it.
