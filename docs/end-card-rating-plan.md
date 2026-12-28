# Plan: rate on the end card

**Status:** queued (2026-12-28), not started. Planned and agreed with the owner;
build only when asked.

## Context
Rating happens rarely because it means opening the details. The best moment
to rate is when a video finishes. Today the end of a video shows the "Up
next" card ([UpNextCard.tsx](../apps/web/src/components/mediaDetail/UpNextCard.tsx))
only when something is queued. More ratings also feed the taste engine.

## What the user sees
- **When it appears:** in the last stretch of a video, when the Up next card shows today, or at the end if nothing is queued. A card appears either way.
- **What it shows:**
  - The video you just watched, with **5 stars and the o button**. Your current rating is filled in, and the o count shows.
  - "Up next · Play next" below that, only when something is queued.
- **One card, not two,** with no extra pop-up. Rating takes one tap, and the card stays until dismissed or the next video starts.
- **It's skipped** in Channels/lean-back sessions, which have their own end behaviour, and in the mini player.

## Changes
1. **[components/mediaDetail/UpNextCard.tsx](../apps/web/src/components/mediaDetail/UpNextCard.tsx)**, renamed to `EndCard`:
   - Takes the current item.
   - Reuses `StarRating` ([components/StarRating.tsx](../apps/web/src/components/StarRating.tsx)), which already saves and updates the cache.
   - Reuses the player's existing `countO`.
   - The Up next part only when `nextQueuedItem` exists.
2. **[components/MediaPlayer.tsx](../apps/web/src/components/MediaPlayer.tsx):**
   - Show the card when `queue.showUpNext` is set (the last stretch) or the video has ended, even with nothing queued.
   - A small close button hides it for this video.
3. **Guide:** one line.

## Verification
- **Unit tests:**
  - The card shows near the end with and without a queue.
  - A star tap saves the rating.
  - o counts.
  - Up next appears only when queued.
  - Not in lean-back or mini.
- **In the dev app:** watch to the end with an empty queue, rate from the card, and check the rating shows on the video. With a queue, the same card offers Play next.
