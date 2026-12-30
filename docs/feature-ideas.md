# Feature ideas queue

**Status:** one small fix queued. Five were built on 2026-12-29 and wait to be checked on the Mac; the ten queued on 2026-12-28 were built the same day. The eight fun features further down were all built on 2026-12-17.

## Queued
- **One set of moods** (queued 2026-12-29). Home has two mood pickers: tonight's
  mood, and a big section of tags also called moods. Call the second one tags,
  there and in Library's side panel. Wording and names only. Full plan:
  [mood-picker-plan.md](mood-picker-plan.md).

## Built 2026-12-29 (to check on the Mac)
- **Session timer** (built 2026-12-29). Asks "How long today?" on opening,
  counts only while the app is in use, warns two minutes before the end, then
  pauses with "Time's up". Stopping there earns 50 Sin, once a day. The time
  left shows in the menu bar. A nudge on purpose: locking, daily limits and
  quiet hours were left out.
- **Ask remembers you** (built 2026-12-29). Say "remember that…" in Ask and,
  once you confirm, it keeps up to 10 short lines about you for every future
  chat; listed and editable in Settings › Personal, private to each profile.
- **More like this moment** (built 2026-12-29). V in the player finds moments
  in other videos that look like the frame on screen, and steps from one to
  the next.
- **Photo to moment** (built 2026-12-29). From a photo to the second of its
  video that looks most like it, and back.
- **Your cut** (built 2026-12-29). Mark parts of a video to skip every time.
  Suggesting parts you always jump over is a possible second step, not built.
- **Sharpen** (built 2026-12-29, off by default). Crisper 480p and 720p while
  playing. Keep or drop it after trying about five videos full screen.

## Built 2026-12-28 (to check on the Mac)
- **Moods for the taste engine** (built 2026-12-28). Pick tonight's mood
  (Slow & sensual, Rough, Solo, Girls only, Group, Quickie, or your own) in
  Made for tonight, Surprise me, Channels' For you or Ask; picks follow it
  until 6 am, and each mood learns from what you watch in it.
- **Skip to the action** (built 2026-12-28). A "Skip to the action · 6:42"
  button at the start of a video, and an optional "Start at the action" setting.
  The point is the first sexual contact, found from ThePornDB chapters, the
  picture, or set by hand.
- **Even volume** (built 2026-12-28). Every video plays at about the same
  loudness, using the loudness scene reading already measures. A switch in
  Settings › Look.
- **Hide logo by cropping** (built 2026-12-28). Finds a studio's corner
  watermark and crops that strip off during playback (no blur, no stretch),
  per video or per studio.
- **Wanted and the calendar, filtered to one muse** (built 2026-12-28). A
  "For: Everyone →" picker on Wanted and the calendar; a muse's page links to
  her releases on the calendar (its own Wanted tab already lists her missing
  scenes).
- **Headphones guard** (built 2026-12-28). When headphones or AirPods
  disconnect mid-video, everything pauses and mutes before sound reaches the
  speakers.
- **Muse notes** (built 2026-12-28). A private note on a muse's page,
  searchable from ⌘K. Brings back performer notes removed on 2026-12-18.
- **Pause screen** (built 2026-12-28). After a few seconds paused, the
  video dims and shows "You're watching": title, studio, date, time left,
  muses, chapter and description.
- **Rate on the end card** (built 2026-12-28). When a video finishes, one
  card with stars and the o button, plus Up next when something is queued.
- **Mac app privacy** (built 2026-12-28). Three small fixes: the window is
  blank in screen shares and screenshots; the Mac sleeping pauses playback
  (and locks, with "Lock when I switch away" on); thumbnails move out of Spotlight's reach.

## Still to check or tune on the Mac
Kept from the plans of built features, which were deleted on 2026-12-29 (the
older ones are in git history).
- **Ask remembers you:** answer time on the 8 GB Air with ten memories saved.
- **More like this moment, Photo to moment:** how good the matches are in the
  real library, and whether 0.85 is the right line between "the same moment"
  and "Closest moment" (`SAME_MOMENT_SIMILARITY` in `ai/visualSearch.ts`).
- **Your cut:** a video that needs converting, where a jump may take a moment.
- **Sharpen:** look, dropped frames and battery over about five videos full
  screen (480p, 720p, one heavily compressed, one converted). Strength is
  `SHARPNESS_STOPS` in `lib/sharpen/shaders.ts`.
- **Hide logo:** detection over about 10 studios, and how often it's wrong.
- **Skip to the action:** the self-check's numbers, and about 10 videos by eye.
- **Mac app privacy:** the window is blank in a shared or recorded screen;
  closing the lid mid-video pauses it, and locks too with "Lock when I switch
  away" on; `mdfind -name .jpg -onlyin "~/Library/Application Support/Arc Light"`
  finds no thumbnails.
- **Headphones guard:** putting AirPods in their case, or unplugging a wired
  pair, pauses and mutes with no sound from the speakers.
- **Position chapters:**
  1. Count videos with ThePornDB chapters and indexed frames; under about 30
     is too few.
  2. Run the self-check with its defaults and look at Missionary against
     Doggystyle. If even that pair is poor, 160 px frames are too small: index
     larger ones before tuning anything.
  3. Then try k (10, 20, 30) and the vote margin, by video and by studio, and
     check about 10 videos by eye.
  4. Leave pairs that keep mixing (Cowgirl and Reverse cowgirl) unrecognised
     rather than merging them. If everything is poor, try an adult-tuned CLIP
     model (`AI_IMAGE_MODEL`), which re-indexes the library.

Fun features chosen by the owner. Ideas rejected earlier (Wrapped-style recaps,
forgotten gems, time-budget sessions, multi-view, toy sync) are deliberately
absent.

## Finding new people and scenes (from StashDB)
1. **Birthdays and milestones in the Feed.** "Born today", "10 years since
   their first scene", "Just passed 100 scenes", for the people you follow.

## Staying hooked
2. **Muse of the week.** Each week one favourite performer takes over Home.
    See below.

## Atmosphere
3. **Peep wall.** A full-screen grid of silent looping previews from the
    whole library, always shifting. Tap one to jump into that scene. Built
    from the previews the artwork queue already makes.
4. **Night shift.** After midnight, a darker, redder palette, bolder copy
    and the most intense picks first on Home ("It's 2 a.m. You know why
    you're here."). Switches back in the morning.
5. **Sizzle reels.** An auto-cut 60-second montage per performer across all
    their scenes in the library, on their page. A few seconds play when you
    hover a performer anywhere. Reuses preview clips.

## While watching
6. **Fire button.** One key (or a 🔥 tap) marks "this is hot" mid-scene.
    The marks draw a heat strip on the seek bar, choose the cover frame, and
    feed Best bits automatically. Check the existing `playback_heatmap`
    table first, and build on it rather than adding a second heat source.

## Bigger features
**Gallery mode.** Photo albums become a proper second half of the app. The
lightbox (zoom, pan, fullscreen, slideshow) already exists; what's new:
favourite stills, a Stills wall, a Photos tab on performer pages (from the
album → video → cast link), a better slideshow (slow pans, crossfades, shuffle
across favourites or one performer), and photos on Home and in the Feed.

**Ranks and seasons.** One progression system tying quests, trophies and
activity together. See "Ranks and seasons — detail" below.

### Muse of the week — detail
- **Who:** every Monday, one performer is drawn from your favourites and
  follows, weighted towards people you've watched less lately, with no repeat
  within N weeks. You can also "Pick my muse" by hand or reroll.
- **Home takeover:** a new banner source, "Muse", added beside Newest,
  Favourites, Random and Hand-picked in `HomeBannerSection`. It shows a
  full-width portrait or scene still, their name, and a short line in the
  app's voice.
- **Their week:**
  - their best scenes in your library (loved, rated and best bits first)
  - their newest StashDB releases, from the existing per-performer catalogue
    (`missingScenes.ts`)
  - "Still missing", with one tap to Wanted
- **Through the week:** a Feed post announcing the muse on Monday. A "Muse"
  badge on their tiles and their performer page. Past muses kept in a small
  hall of fame on Performers.
- **Reuses:** favourites and follows, the hero banner, `missingForPerformer`,
  and the Best bits ranking.

### Ranks and seasons — detail
- **Sin (the points), per profile.** It's derived from history the app already
  keeps, so it can always be recalculated. A `profile_sin_events` ledger
  (profile, kind, ref, points, at; unique on profile+kind+ref) records each
  award once.

  | Source | Points | Limit |
  |---|---|---|
  | Minutes watched (`watch_log`) | 1 per minute | 120 a day |
  | Finishing a video | +20 | once per video per day |
  | First video with a new performer or studio | +30 | once each |
  | Weekly quest done | +100 | +100 bonus for all three |
  | Trophy | Bronze 150, Silver 300, Gold 600 | once each |
  | Follow | +10 | 5 a week |
  | Rate, tier, note | +5 | 50 a day |
  | Fire marks (feature #6) | +2 | capped daily |

  Vault items earn nothing. Decoy sessions earn nothing and see nothing.
- **Ranks (lifetime, never drop).** Curious 0 · Tempted 500 · Hooked 1,500 ·
  Devoted 4,000 · Obsessed 8,000 · Insatiable 15,000 · Depraved 30,000 ·
  Legend 60,000. On launch it's backfilled from existing history, with a
  one-time reveal of your starting rank. Shown as a badge in the top bar.
  Ranking up opens a full-screen moment. In discreet mode only the level
  number shows, never the title.
- **Seasons (calendar quarters).** Each has a name (e.g. "Velvet",
  "Afterhours"), 30 levels at 300 season sin each, and ~8 multi-week season
  challenges worth 500 each. Rewards at set levels:
  - accent colours beyond `ACCENT_PRESETS`
  - themes
  - Home banner styles
  - copy packs
  - avatar rings
  - a season flair

  Rewards are kept forever. At the end, the final level goes into a small hall
  of seasons. No recap story (Wrapped was rejected).
- **Where it shows:**
  - a top-bar badge with a level ring
  - a Season page: level, progress, challenges, the rewards track with locked
    items visible, and the hall
  - unlocked rewards selectable in Appearance settings
  - level-up toasts, which can be muted
- **Build:**
  - server: ledger table + migration, a calculator module, season definitions
    in code, and `GET /api/progress`
  - web: badge, Season page, rank-up overlay, reward gating in Appearance
- **Open decisions:** the rank names, the daily cap, season length, and
  whether every sin gain gets a toast.
