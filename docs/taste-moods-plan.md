# Plan: moods for the taste engine

**Status:** queued (2026-12-28), not started. Planned and agreed with the owner;
build only when asked.

## Context
The taste engine ([server/src/library/taste.ts](../apps/server/src/library/taste.ts)) learns one picture
of what a profile likes and picks from it: Made for tonight on Home, For you in
Surprise me and Channels. But what you want varies by night. The user wants to
tell it tonight's mood and have its picks follow, with each mood learning on
its own from what you watch while it's on.

The user's choices:
- **Moods:** six starter moods, which they can edit, delete or add to.
- **Duration:** a mood lasts until 6 am and applies on every device.
- **Where it's picked:** Made for tonight, Surprise me, Channels' For you, and Ask.

This extends the existing engine, with no parallel feature beside it.

## How it works

### Moods
- **A mood** is a name, a set of tags, and an optional length limit (Quickie is up to 20 minutes).
- **Starters, created per profile on first use:**
  - Slow & sensual
  - Rough
  - Solo
  - Girls only
  - Group
  - Quickie
- **Starter tags** are matched by name, ignoring case, against the library's StashDB tags. A starter tag the library doesn't have is left out.

### Choosing one
- The active mood is stored per profile on the server, with an `until` time.
- The client sends the next local 6 am as `until`. After that time the mood reads as "Any mood".
- Because it's stored on the server, the Mac, the phone and Channels all agree.

### Picking in a mood
`pickCandidates` re-ranks by the mood whenever one is active, so every place that uses it follows without changes of its own.

- **How well a video fits the mood:**
  1. **Its tags:** how many of the mood's tags it has, weighted by rarity. This reuses the engine's existing rarity weighting.
  2. **Once the mood has 3 or more liked videos of its own,** two learned parts are added: people (muses, studio and tags from in-mood likes) and meaning (the text vector centre of in-mood likes). Both reuse the engine's existing affinity and centroid code.
  3. The parts are blended as percentiles, the same way the main engine blends its parts.
- **The score:** 0.35 × your overall taste + 0.65 × mood fit.
- **Which videos qualify:** the top 40% by mood fit and, for Quickie, within its length limit.
- **When nothing fits,** the section says so; it doesn't quietly fall back to unrelated picks.

### Learning per mood
- A table of mood periods, (profile, mood, started, ended), records when each mood was on.
- Fire marks, o's, watching and finishing that fall inside a mood's periods count towards that mood.
- These are the same signals `readSignals` already reads, filtered by time. Ratings carry no date, so they stay global.
- **"Not for me" while a mood is on** means "not for this mood": it's stored with the mood and excludes the video only in that mood.

## Changes

**Server**
1. **Migration `0081_taste_moods.sql`**, plus the drizzle schema in
   [schema.ts](../apps/server/src/db/schema.ts) and the meta journal:
   - `taste_moods` (id, profile_id, name, tag_ids int[], max_minutes, position, created_at)
   - `taste_mood_periods` (id, profile_id, mood_id, started_at, ended_at null)
   - `profile_taste`: add `mood_id` and `mood_until` (nullable)
   - `profile_taste_dismissals`: add `mood_id` (nullable)
   - The dismissals primary key becomes a unique index on (profile, item, coalesce(mood_id, 0)).
2. **New file [library/tasteMoods.ts](../apps/server/src/library/tasteMoods.ts):**
   - Starter seeding.
   - `activeMood(profile)`, which expires a mood past its `until` and closes its period.
   - `setMood(profile, moodId, until)`, which closes the old period and opens a new one.
   - `moodModel(profile, mood, base)`, which uses the engine's helpers to compute mood fit.
   - It's cached like `tasteFor`, with the signature extended by the mood periods.
   - Export `readSignals`, `weightOf`, `percentiles` and the affinity helper from `taste.ts` rather than copying them.
3. **[library/taste.ts](../apps/server/src/library/taste.ts):**
   - `pickCandidates` re-ranks and filters by the active mood.
   - Mood dismissals only exclude within their mood.
4. **[api/taste.ts](../apps/server/src/api/taste.ts):**
   - `GET /api/taste/moods`: the moods, the active one and its `until`.
   - `PUT /api/taste/mood { moodId | null, until }`: choose a mood, or Any mood.
   - `POST`, `PATCH` and `DELETE /api/taste/moods[/:id]`: edit the moods.
   - Picks and surprise responses include `mood`.
   - A dismissal records the active mood.
5. **[api/channels.ts](../apps/server/src/api/channels.ts):** the For you label becomes "For you · Rough" while a mood is on. No other change, since it uses `pickCandidates`.
6. **Ask, in [ai/ask/tools.ts](../apps/server/src/ai/ask/tools.ts):**
   - New `setMood` type in `suggest_action`, with a `mood` name. It matches by name and offers "Any mood" too.
   - It confirms through the existing action card. The client action calls `PUT /api/taste/mood`.

**Web**
7. **[lib/tasteApi.ts](../apps/web/src/lib/tasteApi.ts):**
   - `fetchMoods`, `setMood`, mood CRUD, `nextSixAm()`.
   - `qk.taste.moods` in queryKeys.
   - Choosing a mood invalidates `qk.taste.all` and Channels.
8. **New file [components/MoodPicker.tsx](../apps/web/src/components/MoodPicker.tsx):**
   - One row of pill buttons: Any mood, then each mood.
   - It scrolls sideways on a phone.
   - The active pill is solid, like the picture presets.
   - A final "Edit moods" pill opens the editor.
9. **New file [components/MoodEditor.tsx](../apps/web/src/components/MoodEditor.tsx), a dialog:**
   - Rename, reorder or delete a mood.
   - Pick its tags with the existing tag picker used by filters.
   - Set an optional length limit.
   - Add a new mood.
10. **[home/MadeForTonight.tsx](../apps/web/src/components/home/MadeForTonight.tsx):**
    - MoodPicker sits in the section header.
    - The tagline follows the mood, in the landing-page voice.
    - When the mood has no picks: "Nothing in your library fits this mood yet".
11. **[SurpriseMe.tsx](../apps/web/src/components/SurpriseMe.tsx):** MoodPicker appears when the source is For you.
12. **[AskPanel.tsx](../apps/web/src/components/AskPanel.tsx) and [aiApi.ts](../apps/web/src/lib/aiApi.ts):** the `setMood` action card and its confirm handler.
13. **[TasteSettingsSection.tsx](../apps/web/src/components/TasteSettingsSection.tsx):**
    - A Moods list showing what each mood has learned (top muses and tags), plus "Edit moods".
    - The existing Reset also clears mood periods.
14. **Docs:**
    - The Guide's taste engine entry.
    - The README's taste engine bullet gets "set tonight's mood".

## Verification
- **Server tests** (vitest with the pgvector test DB, in the style of the existing taste tests):
  - Starter seeding skips tags the library doesn't have.
  - A mood expires after its `until` and its period closes.
  - In-mood fire marks count only towards that mood.
  - Re-ranking keeps only videos that fit the mood.
  - Quickie's length limit applies.
  - A mood dismissal excludes the video only in that mood.
  - The Channels For you label changes.
  - Ask's `setMood` proposes the action and doesn't apply it until confirmed.
- **Web tests:**
  - MoodPicker selection.
  - MadeForTonight with a mood and with no picks.
  - `nextSixAm()` before and after midnight.
- **Commands:** `npx tsc -p tsconfig.app.json` in apps/web, server typecheck, and both full test suites.
- **In the running dev app:**
  - Pick Rough on Home and see the picks change.
  - Reload, and the mood is still set.
  - Surprise me and Channels For you follow it.
  - Ask "I'm in the mood for something slow", confirm, and the mood changes.
  - Edit a mood's tags and see the picks change.
- **Commit to main** in steps (server, then web, then Ask), and update the README.
