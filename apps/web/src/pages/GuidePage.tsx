// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { ShortcutList } from "@/components/ShortcutList";
import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { AppShell } from "@/components/AppShell";
import { PageBody } from "@/components/PageBody";
import { DISCREET_SHORTCUT, SEARCH_SHORTCUT } from "@/lib/appearance";
import { cn } from "@/lib/utils";

type Section = { id: string; title: string; lead: string; body: React.ReactNode };

/** An in-app link in the guide's text. */
function To({ to, children }: { to: string; children: React.ReactNode }) {
  return (
    <Link to={to} className="font-semibold text-primary underline-offset-4 hover:underline">
      {children}
    </Link>
  );
}

function Kbd({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="rounded border border-border bg-secondary px-1.5 py-0.5 font-sans text-[11px] font-medium text-foreground/90">
      {children}
    </kbd>
  );
}

/** A run of points: a bold name, then what it does. */
function Points({ items }: { items: [string, React.ReactNode][] }) {
  return (
    <dl className="space-y-4">
      {items.map(([name, text]) => (
        <div key={name} className="grid gap-1 sm:grid-cols-[11rem_minmax(0,1fr)] sm:gap-6">
          <dt className="font-semibold text-foreground">{name}</dt>
          <dd className="text-muted-foreground">{text}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Prose in a step, between its lead and its points. */
function P({ children }: { children: React.ReactNode }) {
  return <p className="text-muted-foreground">{children}</p>;
}

/** A small aside under a step's points. */
function Tip({ children }: { children: React.ReactNode }) {
  return (
    <p className="border-l-2 border-primary/60 pl-4 text-foreground/80">
      <span className="mr-2 text-[11px] font-semibold uppercase tracking-[0.25em] text-primary">Tip</span>
      {children}
    </p>
  );
}

const SECTIONS: Section[] = [
  {
    id: "folders",
    title: "Add your folders",
    lead: "Create your account. Then show Arc Light where you keep them.",
    body: (
      <>
        <P>
          Arc Light doesn't import or copy anything. It's a window onto folders you already have, on
          this computer or on a drive it can reach. The first account you create is the owner: it
          manages the library and the server, and can add profiles for anyone else in the house later.
        </P>
        <Points
          items={[
            ["Where", <>Open <To to="/settings">Settings</To> → Library and add each folder. Add more, or remove one, whenever you like. Removing a folder takes its videos out of the library; it never deletes a file.</>],
            ["Hands off", "Your files stay exactly where they are. Arc Light never moves, changes or uploads them; the one thing it does is rename a video's file, in the same folder, when you mark it done in the Inbox. Everything you add, such as ratings, tags and notes, lives in Arc Light's own database, next to the files and never inside them."],
            ["Self-hosted", "It runs in Docker on your own machine. Nothing leaves it unless you ask for a lookup, and even then only the scene being looked up is sent."],
            ["Several drives", "Folders can be on different drives. If a drive is unplugged, its videos show as missing rather than being forgotten, and come back as they were when it returns."],
          ]}
        />
      </>
    ),
  },
  {
    id: "scan",
    title: "Scan",
    lead: "Every folder, searched. Every video and photo, found.",
    body: (
      <>
        <P>
          A scan walks through each folder, recognises every video and image, and makes the stills,
          previews and frames the rest of the app shows. The first scan of a large collection takes a
          while; after that, only what's new or changed is looked at.
        </P>
        <Points
          items={[
            ["By contents", "Files are recognised by what's in them, not by their name or where they sit. Rename a file, or move it to another folder, and it keeps its ratings, tags, notes, history and everything else you've added."],
            ["Artwork", "Each video gets a cover still, a hover preview, and the frame strip the seek bar uses. These are made once and kept, so browsing stays quick."],
            ["Photos", "Images in a folder of their own become a photo album. Photos sitting next to a video become that video's gallery."],
            ["Not yet in the library", <>New videos wait in the <To to="/inbox">Inbox</To>, not the library, until you've checked them. Nothing half-finished shows up while you browse.</>],
            ["Getting ready", "After a scan, Arc Light reads each video's picture and sound in the background, for More like this moment, Find in video, Skip to the action, Even volume and Hide logo. The first time can take hours; the top bar shows how far it's got, and Settings › Library what it's on. It pauses while you watch something, and each video works as soon as it's done. Keep the app running until it finishes; if you quit, it carries on next time."],
            ["Sync library", "The Sync library button (⇧S) also brings file names on disk in line with the app. Change a video's title, studio, date or cast, even with the drive unplugged, and the next Sync with the drive connected lists every file whose name is out of date, old name over new. Rename them all, or keep any you'd rather leave; a kept name isn't offered again until that video's details change. Then the scan runs as usual."],
          ]}
        />
        <Tip>
          Settings → Library also shows what's missing or duplicated, and where the space on your drives goes.
        </Tip>
      </>
    ),
  },
  {
    id: "inbox",
    title: "Inbox and Sync",
    lead: "Where new arrivals wait to be stripped down and named. One click fills in everything about them.",
    body: (
      <>
        <P>
          A freshly scanned video knows almost nothing about itself. The Inbox is the place to give it
          a proper title, date, cast and studio before it joins the library. Only the owner profile
          can use it.
        </P>
        <Points
          items={[
            ["Sync", "Matches the video to its scene on StashDB and brings in the title, release date, description, cover and tags; the muses, with their photos and profiles; the studio, with its network; and the scene's chapters from ThePornDB."],
            ["Check before saving", "The match is shown before anything is written, so a wrong scene can be skipped. You can also fill in or correct any detail by hand."],
            ["Remembered", "Once a video is matched, the match is kept, so syncing it again later to pick up new details is one click."],
            ["Approve", "Marking a video done renames its file and moves it into the library. With the drive unplugged it still moves into the library, and the file is renamed at the next Sync library. Done too early? Move it back to the Inbox from its menu."],
            ["File names", "Details are never read from file names. The File name field in the Inbox shows the name the file gets when you mark it done, built from the synced details as [Studio] Muses - date - Title; edit it first if you like, and a name you type is kept until the video's details change. The file stays in its folder, and subtitles beside it are renamed with it. A video with no studio keeps its name."],
          ]}
        />
        <Tip>
          Lookups use your own StashDB and ThePornDB API keys. Without them everything else still works;
          you just fill in details by hand.
        </Tip>
      </>
    ),
  },
  {
    id: "library",
    title: "Browse the library",
    lead: "Everything you've let in, twenty to a page, and every way to narrow it down to exactly what you need.",
    body: (
      <>
        <P>
          Open it from <To to="/browse">Library</To> in the top bar. On a wide screen a panel stays beside
          the grid as you scroll, holding search, filters, layout, your studios and your moods. On a
          phone the same controls sit above the grid.
        </P>
        <Points
          items={[
            ["Search", "Searches titles, muses, studios and tags as you type."],
            ["Filters", "The sliders icon opens them: watched or unwatched, organised or not, favourites, Watch Later, who you follow, a minimum star rating, length (under 10 minutes up to over an hour), resolution (SD to 4K), file format, when it was added (today, this week, month or year), and specific tags or muses. Filters combine, and each one shows as a chip you can remove on its own."],
            ["Sort", "Newest release first by default. Also oldest release, recently added, oldest added, title A–Z or Z–A, longest or shortest, recently watched, most played, highest rated, saved for later, largest or smallest file, and random."],
            ["Layout", "Grid shows big tiles. List shows two records a row, each with its year, length and the start of its description; rest the pointer on one for the whole description. Your choice is remembered."],
            ["Studios and Moods", "Your busiest studios, each with how many videos it has, and your most-used tags. One click narrows the grid; click again to clear. Show all lists the rest."],
            ["Pages", "Twenty videos a page, with numbered pages under the grid. The page is part of the address, so going back from a video lands you exactly where you were. Changing a search, filter or sort starts again from page one."],
          ]}
        />
        <P>
          Rest the pointer on a tile and its preview plays. Right-click it, or press <Kbd>C</Kbd>, for its
          menu. Drag it onto a collection to add it there.
        </P>
        <Tip>
          With nothing focused, <Kbd>]</Kbd> and <Kbd>[</Kbd> (or the arrow keys) turn pages, and{" "}
          <Kbd>R</Kbd> opens something at random from what's on screen.
        </Tip>
      </>
    ),
  },
  {
    id: "watching",
    title: "Watch",
    lead: "A full-page player that never forgets where you stopped.",
    body: (
      <>
        <P>
          Click any video to open its page: the player on top, and its cast, studio, tags, chapters and
          related videos below. Leave halfway and it picks up from the same spot next time.
        </P>
        <Points
          items={[
            ["Plays anything", "Videos your browser can play stream directly. Anything else is converted on the fly as you watch, without touching the original and without waiting for a whole conversion first."],
            ["Seek bar", "Frame previews as you scrub, and a faint curve showing the parts you come back to most."],
            ["Fire marks", <>Press <Kbd>X</Kbd> or <Kbd>B</Kbd> to mark the moment hot. Fire marks glow on the seek bar, lead your Best bits, and are listed under Fire marks below the video, to jump back to or remove.</>],
            ["Chapters", "Scene chapters appear as a row of frames that follows playback. [ and ] jump to the previous or next one. They come from ThePornDB, or, where it has none, are read from the picture itself: each part is named after the position it shows (Missionary, Cowgirl, Doggystyle…), learned from your videos that do have ThePornDB chapters, or numbered when it isn't sure. A position is only named once it's right often enough; Settings › Library shows which ones it knows."],
            ["Likely best part", <>Before you've replayed anything, the seek bar shows a dashed guess at where a video heats up, from how much it looks like the moments you've marked hot and how loud it gets. <Kbd>H</Kbd> or <strong>Likely best part</strong> jumps there. Once you've replayed parts, your real curve takes over. Videos are read in the background while nothing is playing.</>],
            ["Picture", "The sun button over the video fixes a scene that looks dark or flat: one tap for Brighter, Punchy or Vivid, or fine-tune brightness, contrast and colour. Each video keeps its own, the file is never changed, and Original puts it back. Double-click a slider to reset just that one."],
            ["Hide logo", "When a studio stamps its watermark in a corner, the Picture panel offers Hide logo: the strip holding it is cropped off while you watch. Nothing is blurred, stretched or zoomed; the picture just gets a little shorter. A studio's page has Hide its watermark to do it for all its videos, and a video's own switch still wins. Logos are found in the background, and casting is never cropped."],
            ["Skip to the action", "Before anything happens, a Skip to the action pill beside Best part jumps past the talking to first contact, and a small tick marks the spot on the seek bar. The point comes from ThePornDB chapters, the picture or read positions, or set it yourself from More › Action starts here. Turn on Start at the action in Settings › Look › Playback to begin there every time; resuming and chapter jumps still win."],
            ["Pause screen", "Leave a video paused for a few seconds and it dims to show what you're watching: title, studio, date, time left, muses, the current chapter and the description. Move the mouse and it's gone. Never shown in discreet mode; turn it off in Settings › Look › Playback."],
            ["End card", "When a video finishes, rate it and add an o right there, with Up next when something is queued."],
            ["Even volume", "Every video plays at about the same loudness, so a quiet scene isn't followed by one that blasts. On by default in Settings › Look › Playback; the file is never changed."],
            ["Your cut", "Press the scissors at the start of a part you never want to see, then again at its end, or Skip this chapter. It's jumped over from then on, with an Undo each time. Click inside a cut on the seek bar to play it once, switch between Your cut and Full in the player, and change or delete cuts in the Your cut tab under the video. Each profile has its own; the file is never changed, and a TV you cast to plays everything."],
            ["Sharpen", "Makes videos up to 720p look crisper when they're shown larger than they are. Off until you turn it on, for every video at once, in the Picture panel or Settings › Look › Playback; hold the button under the switch to compare. It can't bring back detail that was never filmed, uses more battery, and waits while subtitles show."],
            ["More like this moment", <>Press <Kbd>V</Kbd>, or the frame button over the video, to see moments in other videos that look like the one on screen, from everyone or one muse. Pick one to play it, step on with Previous and Next, and go Back to where you were. Matching photos shows the closest shots from the video's own photo set. It goes by position, setting and outfit, not faces, and needs local AI.</>],
            ["X-Ray", "Shows who's in the scene, with a link to each muse."],
            ["Contact sheet", "The whole video laid out as a grid of frames; click one to play from there."],
            ["Queue", "Line up what plays next from any tile's menu, or start Play From Here on any grid to carry on through it."],
            ["Keeps playing", "Scroll down and the controls move into the top bar. Leave the page and a mini player carries on in the corner."],
            ["On a phone", "Double-tap either side of the video to skip; each extra tap skips again."],
            ["And more", "Subtitles, picture in picture, cinema mode, casting to Chromecast or AirPlay, and an optional ambient light that spills the picture's colours around the player."],
            ["Best bits", "Your favourite chapters and most replayed moments, played back to back. Start it with Play best bits in ⌘K, or watch them in Channels' Moments."],
          ]}
        />
        <Tip>
          <Kbd>Space</Kbd> plays and pauses, <Kbd>←</Kbd> <Kbd>→</Kbd> skip 10 seconds, <Kbd>0</Kbd>–<Kbd>9</Kbd>{" "}
          jump to that tenth of the video, and <Kbd>Esc</Kbd> closes it with your place saved.
        </Tip>
      </>
    ),
  },
  {
    id: "organise",
    title: "Make it yours",
    lead: "Mark it. Rank it. Arrange your obsessions exactly the way your mind does.",
    body: (
      <>
        <P>
          Everything here can be done from a tile's menu, from the video's page, or with a single key
          while the pointer rests on a tile.
        </P>
        <Points
          items={[
            ["Favourites and ratings", <>Rate a video one to five stars with <Kbd>1</Kbd>–<Kbd>5</Kbd>, or heart it with <Kbd>L</Kbd>. A heart is five stars, and five stars is a heart. <Kbd>0</Kbd> clears the rating, and every change offers an undo.</>],
            ["Watched", <>Set automatically as you watch, or by hand with <Kbd>W</Kbd>.</>],
            ["Watch Later", "Your own list of what to get to next. Each profile has its own."],
            ["Tags", <>Tags can sit inside families, so a broad tag covers its narrower ones, and can have aliases, so two spellings count as one. Manage them in Settings › Library, under <To to="/tags">Tags</To>.</>],
            ["Studios", <>Studios group into the networks they belong to. See them on <To to="/studios">Studios</To>, the second tab of Muses.</>],
            ["Categories", "Broad shelves, filed by studio: Glamour, Cinematic, Hardcore, Raw, Amateur and Classics come ready, and you can make your own."],
            ["Collections", "Your own sets. Hand-pick what goes in, or set rules (a tag, a muse, a rating) and let them keep themselves up to date as the library grows."],
            ["Series", <>Related scenes, in order, with covers. See <To to="/series">Series</To>.</>],
            ["Photos", <>Photo sets that came with your videos, with a slideshow and zoom, and the stills you've hearted. See <To to="/albums">Photos</To> in Library.</>],
            ["Find in video", "When a photo's album came with a video, the clapperboard in the photo viewer opens that video at the moment that looks most like the photo. Shoots are often photographed separately, so it may be the closest moment rather than the same one. Needs local AI."],
            ["Notes", "Private notes on videos, and on a muse's page under About. Only your profile sees them, and ⌘K search finds a muse by what you wrote about her."],
            ["Missing videos", <>Files the library can no longer find on disk are listed on <To to="/missing">Missing</To>. Everything you added to them is kept, ready for when the file comes back.</>],
          ]}
        />
      </>
    ),
  },
  {
    id: "discover",
    title: "Follow and discover",
    lead: "Follow the ones who keep you up at night, and never miss what they do next, here or on StashDB.",
    body: (
      <>
        <P>
          Following a muse or studio does two things: it brings their videos forward in your own
          library, and it tells Arc Light whose new releases to look for on StashDB.
        </P>
        <Points
          items={[
            ["Muses", <>Profiles, photos, a career timeline and everyone they've worked with. Find them on <To to="/performers">Muses</To>.</>],
            ["Following", <>Follow muses and studios from their pages. <strong>Manage</strong> on <To to="/feed">Feed</To> lists them and suggests more from what you watch.</>],
            ["Feed", <>New videos from who you follow, as one stream to scroll. See <To to="/feed">Feed</To>.</>],
            ["Wanted", <>Scenes on StashDB from muses you follow, at studios you already collect, that you don't have yet. Whether you have one is judged by its synced match, its release date or its title. <strong>For: Everyone →</strong> narrows it to one muse, with every studio or just the ones you collect, and a muse's page opens it already narrowed to her. See <To to="/wanted">Wanted</To>, a tab of Feed.</>],
            ["Releases", <>A calendar of releases from who you follow, the last six months up to today, with the ones you already have greyed out. <strong>From</strong> narrows it to one muse or studio. It's the <strong>Released</strong> tab of <To to="/feed">Feed</To>.</>],
            ["Home", "What you were in the middle of, picks made for tonight, new arrivals, your categories, your moods and the muse of the week, together on one page."],
            ["Made for tonight", "Picks from what you keep going back to: your ratings, o's, fire marks and what you finish and rewatch, each with the reason it was chosen. The ✕ on one says Not for me and teaches it. It also drives For you in Surprise me and Channels, and nudges More like this. See what it has learned, or start it over, in Settings › Your taste."],
            ["Moods", "Set tonight's mood above Made for tonight, or in Surprise me: Slow & sensual, Rough, Solo, Girls only, Group or Quickie, or moods of your own. It lasts until 6 am on every device, and your picks, Surprise me and Channels' For you follow it. Each mood learns from what you watch while it's on, and Not for me in a mood only means not for that mood. Edit moods to rename, reorder or delete them, choose their tags and set a length limit. Ask can set one too: \"I'm in the mood for something slow\"."],
            ["Ask remembers", "Tell Ask \"remember that I don't like long intros\" and, once you press Save, it knows that in every later chat. Up to ten short lines, kept for your profile only; see, change or delete them in Settings › Personal."],
            ["Map", <>Every scene on one map, the ones most alike side by side, gathered into named regions. Drag to move, scroll or pinch to zoom; close in and the dots become posters. Hover for a preview, click to open. The lens shows it by region, by your taste, or by what you've left unexplored, and the search box flies to a title or lights up every scene with a muse, tag or studio. The ring marks the last thing you played. The owner can rename a region from the Regions list. It redraws itself in the background as the library grows. See <To to="/map">Map</To>.</>],
            ["Channels", <>Your library as live TV: favourites, top rated, unwatched, each category and who you follow, each its own channel, always part-way through something. Arrow keys change channel, G opens a guide of the next couple of hours and S sets a sleep timer. Any muse, studio or tag can be watched as a channel too, with the TV button on its page. Nothing watched there goes into your history. The Wall switch at the top swaps the set for a grid of silent previews that keep changing; tap one to play it. See <To to="/channels">Channels</To>.</>],
            ["Moments", <>Your library as a feed of short stretches, one at a time, full screen: your best bits, chapters, the middle of videos you've never opened and the later parts of ones you gave up on early. Swipe, scroll or press ↓ for the next; Enter watches the whole video from there. What you stay on and what you swipe past re-orders what comes next, for as long as the feed is open; nothing is saved and nothing goes into your history. It's the <strong>Moments</strong> switch at the top of <To to="/channels">Channels</To>.</>],
          ]}
        />
        <Tip>StashDB's catalogues are fetched in the background and refreshed weekly, so Wanted and Releases open instantly.</Tip>
      </>
    ),
  },
  {
    id: "you",
    title: "Look back",
    lead: "Every guilty hour, remembered. Your way.",
    body: (
      <>
        <P>
          Every play is recorded for the profile watching it, unless you're in private viewing. Nothing
          leaves the computer.
        </P>
        <Points
          items={[
            ["Sins", <>Your rank and this season's level, the season's trials and rewards, then your viewing in numbers and charts: time watched, favourite muses and studios, when you watch, and trophies to unlock. See <To to="/sins">Sins</To>.</>],
            ["Activity", <>A day-by-day record of what you watched. See <To to="/diary">Activity</To>, the second tab of You.</>],
            ["Session timer", "Opening the app asks how long you mean to stay: 15, 30 or 60 minutes, or no limit. The clock in the top bar shows the time left, sets any other length, and says how long you've been here today. It counts only while a video plays or you're at the controls. Two minutes before the end it says so; at the end the video pauses. Stop there for 50 Sin, once a day, or take five more minutes. Nothing locks. Away for half an hour, it asks again; the switch in its panel turns the question off."],
            ["Quests", <>Three small goals each week, drawn for you on Monday: a studio you've never watched, five videos to rate, a couple of chapters to favourite. Finish all three to clear the week. They're near the top of <To to="/sins">Sins</To>.</>],
          ]}
        />
      </>
    ),
  },
  {
    id: "privacy",
    title: "Keep it private",
    lead: "For the collection nobody else must ever see.",
    body: (
      <>
        <P>
          Each layer works on its own, so turn on as many as suit you. All of them are in Settings →
          Personal and Disguise.
        </P>
        <Points
          items={[
            ["Profiles", "Separate profiles, each with its own PIN, history, lists and settings. One profile never sees another's activity."],
            ["App lock", "Asks for your password, Touch ID or a passkey when the app opens. It can also lock itself after it's been left alone for a while."],
            ["Panic key", <>Press <Kbd>Esc</Kbd> twice to lock at once.</>],
            ["Discreet mode", <><Kbd>{DISCREET_SHORTCUT}</Kbd> blurs every image and preview instantly. Turning it off again can ask for your password.</>],
            ["Private viewing", "Watch without anything being recorded: no history, no stats, no saved position."],
            ["Disguise", "The browser tab, its icon and the sign-in screen always look like Focus, an ordinary focus timer. The decoy password and the panic key open a working timer."],
            ["Headphones guard", "If headphones or AirPods disconnect while something is playing, everything pauses and mutes before it reaches the speakers. Switch it off in Settings › Look › Playback."],
            ["Mac app", "On the Mac app the window is blank in screen sharing, screenshots and recordings, though not to a camera pointed at the screen (Hide from Screen Sharing in the menu bar icon), closing the lid or locking the screen pauses playback and locks too if Lock when I switch away is on, and thumbnails are kept out of Spotlight."],
            ["Decoy", "An optional second password signs in to a working cover app, such as notes or a calculator, instead of your library."],
          ]}
        />
      </>
    ),
  },
  {
    id: "settings",
    title: "Settings and backups",
    lead: "How it looks, where it reaches, and how it keeps your secrets safe.",
    body: (
      <>
        <P>
          <To to="/settings">Settings</To> is in two halves: <strong className="text-foreground">You</strong>,
          which each profile sets for itself, and <strong className="text-foreground">Library & server</strong>,
          which only the owner manages.
        </P>
        <Points
          items={[
            ["Personal", "Your name, how you sign in, what keeps discreet mode locked, and the other profiles on this server."],
            ["Look", "Accent colour, interface size, how much animates, per-page layout, and Playback: even volume, the pause screen, the headphones guard and starting at the action."],
            ["Home", "What the Home page opens on."],
            ["Library", "The folders it scans, scanning, and what's missing or duplicated."],
            ["Network", "Turn on local network access to use Arc Light from a phone or TV on your wifi. It shows the address to open and a QR code to scan."],
            ["Backup & data", "Save the database and your uploaded images as one file, and restore from any backup. Restoring takes a snapshot of the current library first and changes nothing if it fails. Your videos aren't in backups, since they're already safe in your folders."],
          ]}
        />
      </>
    ),
  },
  {
    id: "keys",
    title: "Keyboard",
    lead: "Almost everything has a key. Keep one hand free.",
    body: (
      <>
        <P>
          <Kbd>{SEARCH_SHORTCUT}</Kbd> searches from anywhere, <Kbd>{DISCREET_SHORTCUT}</Kbd> blurs the
          screen, and <Kbd>Esc</Kbd> closes whatever is open.
        </P>
        <Points
          items={[
            ["In a grid", <><Kbd>J</Kbd> <Kbd>K</Kbd> or the arrows move between tiles, <Kbd>Enter</Kbd> opens, <Kbd>Space</Kbd> peeks, <Kbd>P</Kbd> plays, <Kbd>L</Kbd> loves, <Kbd>Q</Kbd> queues and <Kbd>E</Kbd> edits.</>],
            ["In the player", <><Kbd>M</Kbd> mutes, <Kbd>F</Kbd> goes fullscreen, and <Kbd>↑</Kbd> <Kbd>↓</Kbd> change the volume, which is remembered.</>],
            ["In photos", <><Kbd>←</Kbd> <Kbd>→</Kbd> move between photos, <Kbd>+</Kbd> <Kbd>-</Kbd> zoom, and <Kbd>T</Kbd> shows the thumbnail strip.</>],
          ]}
        />
        <P>
          Every shortcut, in grids, the player, photos and the feed, is{" "}
          <a href="#shortcuts" className="font-semibold text-primary underline-offset-4 hover:underline">
            at the end of this guide
          </a>
          .
        </P>
      </>
    ),
  },
];

/** What Arc Light is, in a few words each, above the journey. */
const FACTS: [string, string][] = [
  ["Self-hosted", "Runs on your own computer"],
  ["Hands off", "Only renames what you approve"],
  ["Anywhere at home", "Phone or TV over your wifi"],
  ["Optional lookups", "StashDB and ThePornDB, with your keys"],
];

const STEP_IDS = SECTIONS.map((section) => section.id);

/**
 * The step whose top has passed the upper part of the screen, so its node
 * lights up and every step before it shows as passed.
 */
function useActiveStep(ids: string[]) {
  const [active, setActive] = useState(0);
  useEffect(() => {
    const update = () => {
      const line = window.innerHeight * 0.4;
      let current = 0;
      ids.forEach((id, index) => {
        const node = document.getElementById(id);
        if (node && node.getBoundingClientRect().top <= line) current = index;
      });
      setActive(current);
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [ids]);
  return active;
}

/**
 * How Arc Light works, told as the life of a video: add the folders, scan,
 * check it in the Inbox, find it in the library, watch it, and keep it all
 * private. Each step is a node on one accent line down the page; the node
 * being read lights up and the line fills down to it.
 */
export function GuidePage() {
  const active = useActiveStep(STEP_IDS);
  const progress = SECTIONS.length > 1 ? active / (SECTIONS.length - 1) : 1;

  return (
    <AppShell title="How Arc Light works" ownHeading>
      <PageBody className="pb-32 md:pt-[calc(60px+1rem)]">
        <header className="mx-auto max-w-4xl space-y-6 pb-16 text-center md:pb-24">
          <p className="text-xs font-semibold uppercase tracking-[0.3em] text-primary">Guide</p>
          <h1 className="text-5xl font-black leading-[0.9] tracking-tighter md:text-7xl">
            The life of
            <br />
            <span className="text-primary">a guilty pleasure.</span>
          </h1>
          <p className="mx-auto max-w-2xl text-base text-muted-foreground md:text-lg">
            A private library and player for the collection you keep to yourself. Follow one video
            from the folder it hides in to the moment you press play, and everything Arc Light does
            to it along the way.
          </p>
          <dl className="mx-auto grid max-w-3xl grid-cols-2 gap-x-8 gap-y-5 pt-4 md:grid-cols-4">
            {FACTS.map(([name, text]) => (
              <div key={name} className="space-y-1">
                <dt className="text-sm font-bold text-foreground">{name}</dt>
                <dd className="text-xs text-muted-foreground">{text}</dd>
              </div>
            ))}
          </dl>
        </header>

        <ol className="relative mx-auto max-w-4xl">
          {/* The journey's line: a faint track, with the accent filling it
              down to the step being read. */}
          <li
            aria-hidden
            className="pointer-events-none absolute bottom-8 left-6 top-6 w-px -translate-x-1/2 bg-foreground/10 md:left-8"
          >
            <div
              className="w-full bg-gradient-to-b from-primary via-primary to-primary/40 shadow-[0_0_12px_var(--color-primary)] transition-[height] duration-500 ease-out"
              style={{ height: `${progress * 100}%` }}
            />
          </li>

          {SECTIONS.map((section, index) => {
            const passed = index < active;
            const current = index === active;
            const last = index === SECTIONS.length - 1;
            return (
              <li
                key={section.id}
                id={section.id}
                className={cn(
                  "relative grid scroll-mt-28 grid-cols-[3rem_minmax(0,1fr)] gap-x-5 md:grid-cols-[4rem_minmax(0,1fr)] md:gap-x-10",
                  !last && "pb-20 md:pb-28",
                )}
              >
                <a
                  href={`#${section.id}`}
                  aria-label={`Step ${index + 1}: ${section.title}`}
                  className={cn(
                    "relative z-10 flex size-12 items-center justify-center rounded-full text-sm font-black tabular-nums transition-all duration-500 md:size-16 md:text-lg",
                    current
                      ? "scale-110 bg-primary text-primary-foreground shadow-[0_0_40px_-6px_var(--color-primary)]"
                      : passed
                        ? "bg-background text-primary ring-2 ring-primary"
                        : "bg-background text-muted-foreground ring-1 ring-foreground/15",
                  )}
                >
                  {String(index + 1).padStart(2, "0")}
                </a>

                <section className="min-w-0 space-y-6 pt-1.5 md:pt-3">
                  <div className="space-y-3">
                    <h2
                      className={cn(
                        "text-3xl font-black tracking-tight transition-colors duration-500 md:text-5xl",
                        current ? "text-foreground" : "text-foreground/70",
                      )}
                    >
                      {section.title}
                    </h2>
                    <p className="max-w-2xl text-base text-foreground/80 md:text-xl">{section.lead}</p>
                  </div>
                  <div className="max-w-3xl space-y-5 text-sm leading-relaxed md:text-[15px]">
                    {section.body}
                  </div>
                </section>
              </li>
            );
          })}
        </ol>

        {/* Every shortcut, last: what /help used to be. */}
        <section id="shortcuts" className="mx-auto max-w-3xl scroll-mt-28 space-y-8 pt-16">
          <div className="space-y-3 text-center">
            <p className="text-xs font-semibold uppercase tracking-[0.35em] text-primary">Keyboard</p>
            <h2 className="text-3xl font-black tracking-tight md:text-5xl">Every shortcut</h2>
            <p className="text-base text-foreground/80 md:text-xl">Everything the keyboard does in this app.</p>
          </div>
          <ShortcutList />
        </section>
      </PageBody>
    </AppShell>
  );
}
