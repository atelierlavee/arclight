# Plan: Wanted and the calendar, filtered to one muse

**Status:** queued (2026-12-28), not started. Planned and agreed with the owner;
build only when asked.

## Context
- **Wanted ignores the muse you came from.** A muse's page links to it ("Everyone you're missing →", and "Open Wanted" in Home's muse takeover), but `/wanted` takes no parameters. So you always land on every muse at once.
- **Wanted has no way to narrow to one muse.** The release calendar (Feed › Released, [pages/ReleasesPage.tsx](../apps/web/src/pages/ReleasesPage.tsx)) has a "From: Everyone →" sheet with a search box, but Wanted has nothing like it.
- **The user wants:** to pick one of their own muses and see only her scenes they don't have yet, on both Wanted and the calendar. They chose "filter by my muses", not a search of all of StashDB.
- **Revised 2026-12-28 after an overlap check:** a muse's page already has a Wanted tab ([PerformerWanted.tsx](../apps/web/src/components/PerformerWanted.tsx)) listing all her missing scenes from every studio. So the muse page doesn't open a filtered copy of Wanted. Its link is renamed so it's clear it goes to all muses, and it gains a link to her releases on the calendar, which her page doesn't show. The owner agreed. The filtered view remains, reached from Wanted's own picker.

## What the user sees
**Wanted**
- **"For: Everyone →"** under the heading, next to Check now. It opens the same sheet as the calendar:
  - Your followed muses with scenes missing, most missing first, each with her photo and count.
  - A search box.
- **Picking a muse** puts her in the URL (`/wanted?performer=12`), so the back button and reload keep her. Then:
  - The heading becomes "37 scenes of Name you haven't had yet".
  - All her missing scenes show as a grid, not just the newest few.
  - A switch, **Studios you collect · Every studio**, is added. Wanted's usual rule is studios you collect; a muse's page shows every studio.
  - Links: "Her page →" and "On the calendar →".
  - The Hunt rings and Suggested muses are hidden, because they're about everyone.
- **Everyone** in the sheet goes back to the normal page.
- **A muse you don't follow** still works when reached from her page, because the server endpoint takes any muse. Her name comes from her muse record.
- **Each muse's heading** in the normal list gets a small "Only her" link that filters to her.

**Release calendar (Feed › Released)**
- **It can open filtered:** `/feed?view=calendar&performerId=12` opens with "From:" already set to her. The `performerId` search param already exists on the Feed route.
- **Choosing in "From"** updates the URL the same way. Picking a studio clears `performerId`, since studios are picked by name.
- **"In Wanted →"** appears when filtered to a muse, linking to her filtered Wanted.

**Links from a muse**
- **Muse page Wanted tab** ([components/PerformerWanted.tsx](../apps/web/src/components/PerformerWanted.tsx)):
  - "Everyone you're missing →" is renamed **"All muses in Wanted →"** and still opens the whole of Wanted. The tab itself is already her filtered list, so no copy of it is made.
  - A new link, **"Her releases on the calendar →"**, goes to `/feed?view=calendar&performerId=id`.
- **"Open Wanted"** in [components/home/MuseTakeover.tsx](../apps/web/src/components/home/MuseTakeover.tsx) becomes **"All muses in Wanted"**, for the same reason.

## Changes
1. **Shared picker:** move the calendar's `SourcePicker` out of `ReleasesPage.tsx` into `components/SourcePicker.tsx`.
   - It takes keyed items `{ key, name, count }` and a `label` of "From" or "For".
   - The calendar keys by name and Wanted by performer id. Faces are still matched by name against who you follow.
2. **[router.tsx](../apps/web/src/router.tsx)** `/wanted`: add `validateSearch` → `{ performer?: number; studios?: "all" }`, with ids validated as `feedRoute` does.
3. **[lib/missingScenesApi.ts](../apps/web/src/lib/missingScenesApi.ts):**
   - `fetchPerformerWanted(id, { allStudios })`. The server route already takes `?studios=all` (api/missingScenes.ts), and defaults to studios you collect.
   - Its two current callers pass `allStudios: true`, so nothing changes for them.
   - The query key becomes `qk.wanted.performer(id, studios)`.
4. **[pages/WantedPage.tsx](../apps/web/src/pages/WantedPage.tsx):**
   - Read the search params.
   - Render `SourcePicker label="For"`. Its items come from `data.performers`, keyed by id; a muse given in the URL but not in that list is added from `fetchPerformer` ([lib/performerApi.ts](../apps/web/src/lib/performerApi.ts)).
   - A filtered branch: heading, studios switch, `StashDbSceneReel grid`, cross-links. Hunt and Suggested are hidden.
   - "Only her" on each group.
5. **[pages/ReleasesPage.tsx](../apps/web/src/pages/ReleasesPage.tsx) and [pages/FeedPage.tsx](../apps/web/src/pages/FeedPage.tsx):**
   - FeedPage passes `performerId` to the calendar.
   - The calendar resolves it to a name with `fetchPerformer`, sets `source` once, and writes picks back to the URL with `navigate({ replace: true })`.
   - The "In Wanted →" link.
6. **Links:** PerformerWanted and MuseTakeover, as above: renamed, plus the calendar link.
7. **Guide:** update the Wanted entry in [pages/GuidePage.tsx](../apps/web/src/pages/GuidePage.tsx) (pick a muse; opening from her page filters to her).

The server needs no changes.

## Verification
- **Web tests:**
  - WantedPage: with `?performer`, only her scenes and the right heading; the studios switch changes the request; Everyone clears it.
  - SourcePicker: keyed items and search.
  - ReleasesPage: opens filtered from `performerId`.
  - PerformerWanted: the calendar link carries the id, and the Wanted link reads "All muses in Wanted".
- **Commands:** `npx tsc -p tsconfig.app.json`, and the full web test suite.
- **In the dev app:**
  - From a muse's page, "All muses in Wanted" opens the whole page, and "Her releases on the calendar" opens the calendar set to her.
  - On Wanted, picking her in "For:" shows only her scenes.
  - Switching studios changes the list.
  - On the calendar, she's preselected, and back and forward keep the filter.
  - Picking Everyone restores the full page.
- **Commit to main.**
