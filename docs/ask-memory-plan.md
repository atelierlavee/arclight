# Plan: Ask remembers you

**Status:** queued (2026-12-28), not started. Planned and agreed with the owner;
build only when asked.

## Context
Every Ask chat (⌘K › Ask) starts from nothing. It sees the last few questions of
the same chat ([ai/ask/agent.ts](../apps/server/src/ai/ask/agent.ts), `withContext`,
`CONTEXT_QUESTIONS`), but anything said in an earlier chat is gone. So "something
with my favourite" or "you know I don't like long intros" mean nothing to it.

This feature gives each profile a short list of things Ask knows about them,
written only by the user and given to Ask at the start of every chat.

## What the user sees
- **Saving a memory, by asking:** "Remember that I don't like long intros". Ask
  answers with a confirmation card, like the ones it already shows for Watch
  Later and collections: **Remember: you don't like long intros · Save / Cancel**.
  Nothing is saved until Save is tapped.
- **Saving a memory, offered by Ask:** when something said sounds lasting ("ugh,
  I hate POV"), Ask may offer the same card. It is never saved without the tap.
- **Only what you say.** Memories are never inferred from watching; the taste
  engine already covers that side.
- **Forgetting:** "forget that I hate POV" offers **Forget: you hate POV ·
  Forget / Cancel**, also confirmed.
- **Settings › Personal, under Saved chats:** "What Ask remembers": the list,
  each line editable or deletable, an "Add" field and "Clear all".
- **The limit:** at most 10 memories, each one line (120 characters). At 10,
  the card says the list is full and links to Settings to make room. Nothing is
  dropped silently.

## How Ask uses them
- **In the prompt:** the memories go into the system prompt as one short block,
  "About the user (they told you this):" with one line each, ahead of "Today is …".
  The 4B model re-reads the system prompt for every question, which is why the
  list is capped at 10 short lines.
- **Rules given with it:** use memories to choose and to read vague requests
  ("my favourite", "the usual"); never repeat them back unasked; leave out what
  the user says they dislike; still use the tools for every fact.
- **Muse names:** a memory that names a muse is passed to the existing name
  matching ([ai/ask/names.ts](../apps/server/src/ai/ask/names.ts)) with the
  question, so "my favourite" can resolve to her id the same way a mention does.
- **A small model will sometimes apply a memory clumsily.** Memories nudge
  answers; they don't control them.

## Privacy
- **Per profile:** each profile has its own list. Other profiles never see it.
- **The decoy profile** has no memories: none are stored, the card isn't offered,
  and the Settings list isn't shown.
- **On the Mac:** nothing leaves the machine, like the rest of Ask.
- **Backups include memories.** Unlike chats, which backups leave out
  ([backup/create.ts](../apps/server/src/backup/create.ts)), memories are a few
  lines the user wrote, like notes. Change this if the owner prefers otherwise.
- **The activity log** records "Ask memory added/removed", never the text.

## Changes
**Server**
1. **Migration `ask_memories`** (next free number at build time), with the schema
   in [db/schema.ts](../apps/server/src/db/schema.ts) and the meta journal:
   `id`, `profile_id` (cascade on delete), `text` (≤ 120), `created_at`, `updated_at`.
2. **New file `ai/ask/memories.ts`:** list, add (10-line cap, trims, rejects
   duplicates), update, remove, and `memoryLines(profileId)` for the prompt.
3. **[ai/ask/prompt.ts](../apps/server/src/ai/ask/prompt.ts):** `systemPrompt`
   takes the memories and adds the block and its rules only when there are some,
   so the prompt doesn't grow for users without memories.
4. **[ai/ask/tools.ts](../apps/server/src/ai/ask/tools.ts):** `suggest_action`
   gains `remember` (text) and `forget` (text, matched to the closest saved line).
   Like the other actions, nothing changes until the user confirms.
5. **API:** `GET/POST /api/ask/memories`, `PUT/DELETE /api/ask/memories/:id`,
   for the signed-in profile; refused for the decoy.
6. **Backups:** include `ask_memories` in [backup/create.ts](../apps/server/src/backup/create.ts) and restore.

**Web**
7. **[AskPanel.tsx](../apps/web/src/components/AskPanel.tsx):** the Remember and
   Forget confirmation cards, using the existing action card.
8. **New `AskMemorySettingsSection.tsx`** in Settings › Personal, under
   `AskChatsSettingsSection`, and in the settings search index.
9. **Docs:** a Guide line in the Ask entry, a README bullet, and a note in
   docs/ARCHITECTURE.md's Ask section.

## Verification
- **Server tests:**
  - The memory store: 10-line cap, 120-character limit, duplicates, per-profile
    isolation, refused for the decoy.
  - `systemPrompt` with and without memories (unchanged when there are none).
  - `suggest_action` remember/forget returns an action and saves nothing.
  - The API routes, and backup/restore round-trip.
- **Web tests:** the confirmation cards save or remove on confirm only; the
  Settings list edits, deletes and clears.
- **Commands:** both typechecks and both full test suites.
- **In the dev app and on the Mac:** "remember that Riley is my favourite", then a
  new chat with "something with my favourite" finds her videos; "forget that";
  the decoy shows nothing; check answer time on the Air with 10 memories saved.
