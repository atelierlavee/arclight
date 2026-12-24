# Declutter plan

Agreed 2026-12-24. The app grew one page per feature. This plan makes it calmer
without removing any feature: it settles the names, gives every page a home, and trims
the overlap. There are six steps, one commit each, and old URLs keep working.

Status: [x] 1 · [x] 2 · [x] 3 · [x] 4 · [x] 5 · [x] 6

## 1. One name per idea
| Idea | Name |
|---|---|
| A moment marked with X or B | **Fire mark** (was also "hot moment") |
| Your top marked moments | **Best bits** |
| Full-screen feed of short parts (Channels) | **Moments** |
| Birthdays and milestones in the Feed | **Milestones** (was also "Moments") |
| Scenes in order | **Series** (was also "Stories") |
| Watch history | **Activity** (was also "Diary") |
| Rank, quests, stats | **You**, with tabs Sins and Activity |

URLs stay as they are (`/series`, `/diary`, `/sins`).

## 2. Every page gets a home; a lighter top bar
- **Library** tabs: Videos · Map · Photos (Albums and Stills merged) · Series · Folders.
- **Feed** tabs: Following · Released · Wanted.
- **Muses** tabs: Muses · Studios.
- **Settings → Library** gains Missing files and tag management.
- **Top bar right side:** Search, Queue, Notifications, Profile. Rank, library health, scan
  progress and the discreet toggle move into the profile menu. Discreet mode keeps its
  shortcut.
- Old URLs redirect to the new tabs, and breadcrumbs follow.
- As built: the tabs sit in the top bar on wider screens (`SectionTabs`, defined in
  `lib/navData.ts`), while phones use the drawer and Feed's in-page tabs. No redirects were
  needed because every page kept its URL. The scan pill and the discreet indicator stay in
  the bar, since each shows only while something is happening.

## 3. Fewer ways to pick, a shorter Home
- Four ways to pick: Made for tonight (Home), Surprise me, Channels (with Wall and Moments),
  and Map (a Library tab).
- Home's seven rows: opening banner, Keep watching, Made for tonight, New arrivals, Mood
  tabs, Muse of the week, end card.
- Leaving Home: Because you watched, the Best bits card, the Favourite stills row and the
  Cast row.
- As built: the "Library scene" row stayed. It is the categories poster wall (Glamour,
  Cinematic…), not a teaser for the library, so Home has eight rows. Best bits for the whole
  library moved to ⌘K as "Play best bits".

## 4. Calmer muse pages and video menu
- **Muse page:** the header, then their videos, then tabs for About (facts and career),
  Photos, Series, Stats ("you and them") and Wanted.
- **Video menu:** about six items (play, queue, Watch Later, add to collection, edit, more
  like this). Admin actions (Move back to Inbox, rename, sync) move to the Edit screen.
- As built: the muse's Series and Wanted were already views on their video wall, so the
  tabs under the wall are About (career, often with, sizzle reel), Photos and Stats. The
  watch page's More menu keeps queue, contact sheet, watched, count, Hall of fame and Edit
  details. Sync, copying the file name, organised and back to Inbox show as buttons while
  editing, and stay in the menu on a phone, where Edit can't open.

## 5. Consistent keys, simpler Settings
- One meaning per key everywhere. **F is fullscreen**, and favourite moves to another key,
  chosen so it doesn't clash with H (Likely best part). The shortcut list is regrouped into
  anywhere, browsing and watching.
- Settings goes from 7 tabs to 5, with rarely used options under **Advanced**.
- As built: favourite is **L** in the library, as it already was on Feed ("like"). Settings
  has Personal, Disguise and Look, then Library (which gains the Home settings) and Server
  (Backup, Cache and Network). Old `?tab=home` and `?tab=network` links still land on their
  sections. No separate Advanced block was needed: risky options were already under the
  Danger zone, and the shortcut list was already grouped by place.

## 6. Polish
- The rank badge leaves the top bar. Sins itself stays.
- Pop-ups only for undo and errors.
- The mood voice stays. Trim it only where two slogans share a screen.
- As built: the rank badge left in step 2. Of 66 pop-ups, the 32 errors and 12 with undo
  stay, and so do the ones that report something you can't otherwise see (copied, private
  viewing, results, the queue, Ask's actions). Follow/unfollow and Feed's Watch Later no
  longer pop up, since the button shows it. The muse page's video heading keeps one slogan
  instead of two.

## Every step
Update the tests, check the old links, update the Guide, the shortcut list and the README,
and try it on the Mac before the next step.
