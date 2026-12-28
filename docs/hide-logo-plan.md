# Plan: hide logo by cropping

**Status:** queued (2026-12-28), not started. Planned and agreed with the owner;
build only when asked.

## Context
Many studios stamp a logo in a corner for the whole video. The owner wants it
gone while watching, by **cropping** the strip of picture that holds it, not
by blurring it. The file is never touched: only playback is cropped, the way
picture settings (`pictureFilter` in
[lib/playerPrefs.ts](../apps/web/src/lib/playerPrefs.ts)) only change how the
player draws the video.

## What the user sees
- **The crop.** With Hide logo on, the strip holding the logo is cut away: usually the bottom 6–10%.
  - The picture is not stretched or zoomed. It gets slightly shorter, centred, with slightly thicker black bars.
  - A logo at the top is cropped from the top.
  - A side-corner logo is cropped from whichever edge costs less picture: a strip from the top or bottom, or a column from the side.
- **Switches:**
  - **Per video:** "Hide logo" in the player's Picture panel (`PictureControl`). It's only shown when a logo was found.
  - **Per studio:** "Hide its watermark" on the studio page, which is the default for all its videos.
  - A per-video choice beats the studio default.
- **What follows the crop:**
  - Full screen, cinema mode and the mini player crop the same way.
  - Thumbnails, previews and the contact sheet are untouched.
  - Subtitles are moved up above the cropped strip.
- **Safety limits:**
  - The crop is the logo plus a small margin, capped at 15% of the picture. Past that, nothing is cropped.
  - Casting is never cropped, because the TV plays the file itself.

## How the logo is found
1. **Per video.** Take ~20 frames spread across the video with ffmpeg, at about 640 px wide. The seek-bar sprite frames are too small for small logos.
   - A logo is the patch whose pixels barely change across all frames while the rest does, and which has strong edges.
   - For each pixel, compute the variation over time and the edge strength. Keep low-variation, high-edge pixels in the outer 20% border, and take their bounding box.
   - Reject anything with no such box, a box with too few pixels, or a box away from the edges.
   - Dark and near-static videos are skipped: every pixel is low-variation there, so it can't tell.
2. **Per studio.** A box found in at least 3 of a studio's videos, at roughly the same place, confirms it for the whole studio. That covers its videos where step 1 couldn't decide.
   - A per-video box that disagrees with the studio's is ignored, unless the video has no studio.
   - Boxes are kept as fractions of the frame, so different resolutions agree.
3. **The crop.** From the box: which edge, and how much (box extent plus a 1% margin), capped at 15%.
4. **When it runs.** In the background, under the same idle rules as scene reading and the visual index (`busyReason()` in [ai/busy.ts](../apps/server/src/ai/busy.ts)): only while nothing plays, and on a Mac when idle and plugged in. It's resumable: done videos are recorded.

## Changes
**Server**
1. **Migration** (next number), plus [db/schema.ts](../apps/server/src/db/schema.ts) and the meta journal:
   - `video_logos` (media_item_id PK, box jsonb as frame fractions or null, checked_at, frames_key)
   - `studios.logo_box` (jsonb, null) and `studios.hide_logo` (bool, default false)
   - `media_items.hide_logo` (bool, null = follow the studio)
2. **New file [library/logoDetect.ts](../apps/server/src/library/logoDetect.ts):**
   - Frame grabbing at low priority, spawning ffmpeg the same way `readLoudness` does in [library/sceneReading.ts](../apps/server/src/library/sceneReading.ts).
   - Pure `findLogoBox(frames)` and `studioLogoBox(boxes)`.
   - `cropFor(box)` returns `{ edge, fraction } | null`.
   - The pass loop and scheduling mirror `runReadingPass`/`enableSceneReading`.
3. **API:**
   - **Media item detail** ([api/mediaItemDetail.ts](../apps/server/src/api/mediaItemDetail.ts)): returns `logoCrop: { edge, fraction, hidden } | null`, with `hidden` resolved from video then studio.
   - **`PUT /api/media-items/:id/hide-logo { hide: true | false | null }`.**
   - **The studio update route:** accepts `hideLogo`.
   - All of them are owner or edit profiles only, like Edit details.

**Web**
4. **[components/mediaDetail/PlayerMedia.tsx](../apps/web/src/components/mediaDetail/PlayerMedia.tsx):** while `mode === "playing"` and `logoCrop.hidden`, crop the `<video>`.
   - The crop is `clip-path: inset(...)` on the cropped edge, plus a `translate` of half the fraction, so the remaining picture stays centred.
   - It's only in "playing" mode; posters and preview clips are left alone.
5. **Subtitles:** while cropped from the bottom, set each active `VTTCue.line` so cues sit above the strip. This hooks into [useSubtitles.ts](../apps/web/src/components/mediaDetail/useSubtitles.ts).
6. **[PictureControl.tsx](../apps/web/src/components/mediaDetail/PictureControl.tsx):** a "Hide logo" switch row, only when `logoCrop` exists. Hidden while casting, like the rest of the panel.
7. **Studio page:** a "Hide its watermark" switch, only when the studio has a `logo_box`.
8. **Docs:**
   - A Guide entry in the player section.
   - A README Watching bullet.
   - A "Logo detection" section in docs/ARCHITECTURE.md.

## Verification
- **Unit tests:**
  - `findLogoBox` on synthetic frames: a static corner logo over changing noise is found. A static frame with no logo returns null. A dark or static video is skipped. A logo in the middle is rejected.
  - `studioLogoBox` needs 3 agreeing videos.
  - `cropFor` picks the cheaper edge and respects the 15% cap.
- **API tests:**
  - The video choice beats the studio default.
  - Edit rights are enforced.
- **Web tests:**
  - The crop style only in playing mode.
  - Subtitle cues moved up.
  - The switch only shows when a logo exists.
- **Commands:** both typechecks and both full test suites.
- **In the dev app:**
  - Play a video with a corner logo: the strip is cut, nothing is stretched, and the black bars grow.
  - Full screen and the mini player match.
  - The switch toggles it, and the studio default applies to its other videos.
- **Tuning on the Mac:** check detection over the real library, about 10 studios, and the false-positive rate.
