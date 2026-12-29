# Plan: one set of moods

**Status:** queued 2026-12-29, not built. Wording and names only: no server change, no migration, nothing saved is affected.

## Context
"Mood" means two different things in the app:

1. **Tonight's mood**, from the taste engine: Slow & sensual, Rough, Quickie, or your own. It lasts until 6 am and steers Made for tonight, Surprise me and Channels' For you. Picked in Made for tonight on Home ([components/MoodPicker.tsx](../apps/web/src/components/MoodPicker.tsx)).
2. **Your biggest tags, called moods.** The full-width section just below it on Home ([components/home/DiscoverScenes.tsx](../apps/web/src/components/home/DiscoverScenes.tsx)) and the "Moods" list in Library's side panel ([components/browse/StudioSidebar.tsx](../apps/web/src/components/browse/StudioSidebar.tsx)). Picking one there doesn't touch tonight's mood.

So Home shows two mood pickers, one under the other, that ignore each other. After this, "mood" only ever means the first.

## What the user sees
- **Made for tonight** doesn't change. It's the one place on Home to set the mood.
- **The full-width section** keeps its look, previews, taglines, shuffle and "What's your poison?" heading. Only the shuffle button's tip changes: "Five more in this mood" becomes "Five more like this".
- **Library's side panel** says **Tags**, with "Show all tags" and "Show fewer tags".

## How
Line numbers are from 2026-12-29 and may have moved.

1. **`apps/web/src/components/home/DiscoverScenes.tsx`**
   - Rename the component `MoodPicker` to `TagScene`. Two components share the name today.
   - Text: `aria-label="Pick a mood"` (167) becomes "Pick a tag"; the tab list's `aria-label="Moods"` (348) becomes "Tags"; the shuffle `title` (379) becomes "Five more like this".
   - Names inside: `MOODS`, `MOOD_PICKS`, `MOOD_CYCLE_SECONDS`, `MOOD_TAGLINES`, `moods`, `mood` and `data-mood` (set at 359, read at 159; change both together) become their tag versions. The rows already use `tag` as a loop variable, so call the picked one `picked`.
   - Update the comments that say mood, including the one above the component.
2. **`apps/web/src/components/home/EditorialHome.tsx`**: the import (9) and its use (139).
3. **`apps/web/src/lib/queryKeys.ts`** (77-78): `mediaItems.mood` becomes `mediaItems.tagShuffle`, with the key `"tag-shuffle"`. Leave `taste.moods` (165-166) alone: that's the real one.
4. **`apps/web/src/lib/nightShift.ts`** (131, 169-173) and `nightShift.test.ts`: `nightMoods` becomes `nightTags`. What it does stays the same.
5. **`apps/web/src/components/browse/StudioSidebar.tsx`**: "Moods" (144, 145) and "Show fewer moods / Show all moods" (173).
6. **`apps/web/src/components/SpotlightSearch.tsx`** (298): drop "moods" from the Tags page's keywords, so searching for it doesn't lead to tags.
7. **`apps/web/src/pages/GuidePage.tsx`**: "your studios and your moods" (144) and "Studios and Moods" (153) say tags; in Home (256), "your moods" becomes "your biggest tags". Leave the "Moods" entry (258): that's the real one.

Leave alone: `components/MoodPicker.tsx`, `MoodEditor.tsx`, `lib/tasteApi.ts`, `lib/useMood.ts` and everything on the server.

## Verification
- **Tests:** add a small one for `TagScene`: it shows the biggest tags, and picking one never calls `setMood`. The existing `MoodPicker.test.tsx`, `MadeForTonight.test.tsx` and `nightShift.test.ts` still pass.
- **Run:** `npm test --workspace apps/web`, `npm run lint --workspace apps/web` and `npx tsc --noEmit -p apps/web/tsconfig.app.json`.
- **Search for leftovers:** `grep -rniE "mood" apps/web/src/components/home/DiscoverScenes.tsx apps/web/src/components/browse` finds nothing.
- **By hand:** on Home, set a mood in Made for tonight, then pick tags and shuffle in the big section; tonight's mood stays as set. Check the section after midnight, or with Night shift on. Check Library's side panel.
- **When done:** move the entry in [feature-ideas.md](feature-ideas.md) to built, and update the status above.
