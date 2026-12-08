// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate, type LinkOptions } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Search, X } from "lucide-react";
import { openSearch } from "@/lib/appEvents";
import { isBackupStale } from "@/lib/backupApi";
import { fetchItem } from "@/lib/mediaItemApi";
import { useInboxCount } from "@/lib/navData";
import { useIsOwner } from "@/lib/profile";
import { qk } from "@/lib/queryKeys";
import { useLibraryStats } from "@/lib/statsApi";
import { useFocusTrap } from "@/lib/useFocusTrap";
import { cn } from "@/lib/utils";
import { useAppActions } from "./appActions";
import { Portal } from "./Portal";
import { SurpriseMe } from "./SurpriseMe";

/** "just now", "12m ago", "3h ago", "yesterday", "5d ago". */
function since(iso: string): string {
  const seconds = (Date.now() - Date.parse(iso)) / 1000;
  if (!Number.isFinite(seconds) || seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)}h ago`;
  if (seconds < 2 * 86_400) return "yesterday";
  return `${Math.floor(seconds / 86_400)}d ago`;
}

// What you last opened from here, newest first. Per browser, and only a
// convenience: storage that throws or comes back empty just means no row.
const RECENT_KEY = "arclight:launcher-recent";
const RECENT_MAX = 5;
function readRecent(): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((k): k is string => typeof k === "string") : [];
  } catch {
    return [];
  }
}
function recordRecent(key: string): void {
  try {
    const next = [key, ...readRecent().filter((k) => k !== key)].slice(0, RECENT_MAX);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // Not remembered this time; nothing else depends on it.
  }
}

const GROUPS = ["Watch", "Library", "You", "Do", "Settings"] as const;
type Group = (typeof GROUPS)[number];

type Entry = {
  key: string;
  label: string;
  group: Group;
  /** Other words it should be found by. */
  keywords?: string;
  /** Small live figure after the name: a count, a time, a state. */
  detail?: ReactNode;
  /** The detail wants attention: something to deal with. */
  warn?: boolean;
} & ({ link: LinkOptions } | { run: () => void });

/** Best matches first: names that start with the query, then contain it. */
function match(entries: Entry[], query: string): Entry[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const scored = entries
    .map((entry) => {
      const label = entry.label.toLowerCase();
      const words = `${label} ${entry.keywords ?? ""} ${entry.group}`.toLowerCase();
      const score = label.startsWith(q) ? 0 : label.split(" ").some((w) => w.startsWith(q)) ? 1 : words.includes(q) ? 2 : -1;
      return { entry, score };
    })
    .filter((s) => s.score >= 0);
  return scored.sort((a, b) => a.score - b.score).map((s) => s.entry);
}

/**
 * Everything in the app behind one search field.
 *
 * Type and the pages, actions and settings tabs narrow to what you meant;
 * arrows and Enter pick one. Nothing typed, it's the whole map: what you
 * opened last, then every place grouped in big type. A query that names no
 * page falls through to searching the library for it.
 */
export function AppDrawer({
  open,
  onClose,
  nowPlayingId,
  onOpenNowPlaying,
}: {
  open: boolean;
  onClose: () => void;
  /** The mini player's video, or null when nothing is playing in it. */
  nowPlayingId: number | null;
  onOpenNowPlaying: () => void;
}) {
  const [surprise, setSurprise] = useState(false);

  // Rendered outside the `open` guard, as in the ⌘K palette: choosing
  // "Surprise me" closes the launcher, which would unmount a dialog inside it.
  const surpriseDialog = surprise ? <SurpriseMe onClose={() => setSurprise(false)} /> : null;

  return (
    <>
      {surpriseDialog}
      {open && (
        <Launcher
          onClose={onClose}
          nowPlayingId={nowPlayingId}
          onOpenNowPlaying={onOpenNowPlaying}
          onSurprise={() => setSurprise(true)}
        />
      )}
    </>
  );
}

function Launcher({
  onClose,
  nowPlayingId,
  onOpenNowPlaying,
  onSurprise,
}: {
  onClose: () => void;
  nowPlayingId: number | null;
  onOpenNowPlaying: () => void;
  onSurprise: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  useFocusTrap(dialogRef, true);
  const navigate = useNavigate();
  const isOwner = useIsOwner();
  const actions = useAppActions();
  const inboxCount = useInboxCount();
  const { data: stats } = useLibraryStats();
  // The player already loaded this, so it comes from cache.
  const { data: nowPlaying } = useQuery({
    queryKey: qk.mediaItem.detail(nowPlayingId ?? 0),
    queryFn: () => fetchItem(nowPlayingId!),
    enabled: nowPlayingId !== null,
  });
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [recent] = useState(readRecent);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const scan = stats?.lastScan;
  const scanDetail = !scan
    ? "never"
    : scan.status === "running"
      ? "scanning…"
      : scan.status === "failed"
        ? "failed"
        : since(scan.finishedAt ?? scan.startedAt);

  const entries = (
    [
      nowPlayingId !== null &&
        !!nowPlaying && {
          key: "now-playing",
          label: "Now playing",
          group: "Watch",
          keywords: "player resume",
          detail: <span className="sensitive">{nowPlaying.title}</span>,
          run: onOpenNowPlaying,
        },
      { key: "home", label: "Home", group: "Watch", link: { to: "/" } },
      { key: "feed", label: "Feed", group: "Watch", keywords: "new following", link: { to: "/feed" } },
      { key: "following", label: "Following", group: "Watch", keywords: "follow", link: { to: "/following" } },
      { key: "surprise", label: "Surprise me", group: "Watch", keywords: "random shuffle", run: onSurprise },

      { key: "browse", label: "Browse", group: "Library", keywords: "library videos all", link: { to: "/browse", search: {} } },
      { key: "albums", label: "Albums", group: "Library", keywords: "photos pictures", link: { to: "/albums" } },
      { key: "series", label: "Series", group: "Library", link: { to: "/series" } },
      { key: "tags", label: "Tags", group: "Library", keywords: "categories", link: { to: "/tags" } },
      { key: "performers", label: "Performers", group: "Library", keywords: "people cast", link: { to: "/performers" } },
      { key: "studios", label: "Studios", group: "Library", keywords: "networks sites", link: { to: "/studios" } },
      { key: "releases", label: "Release calendar", group: "Library", keywords: "upcoming new stashdb scenes calendar", link: { to: "/releases" } },
      { key: "wanted", label: "Wanted", group: "Library", keywords: "missing stashdb scenes don't have collect", link: { to: "/wanted" } },
      { key: "favourites", label: "Favourites", group: "Library", keywords: "favorites liked hearts", link: { to: "/browse", search: { favorite: "true" } } },
      { key: "unwatched", label: "Unwatched", group: "Library", keywords: "not seen new", link: { to: "/browse", search: { watched: "false" } } },

      { key: "stats", label: "Your stats", group: "You", keywords: "statistics numbers wrapped", link: { to: "/stats" } },
      { key: "diary", label: "Sin Journal", group: "You", keywords: "diary activity history log", link: { to: "/diary" } },
      { key: "tiers", label: "Tier list", group: "You", keywords: "ranking", link: { to: "/tiers" } },
      { key: "taste", label: "Taste map", group: "You", keywords: "map bubbles who what watch", link: { to: "/taste" } },
      { key: "vault", label: "Vault", group: "You", keywords: "hidden private", link: { to: "/vault" } },

      isOwner && {
        key: "inbox",
        label: "Inbox",
        group: "Do",
        keywords: "new files organise",
        detail: inboxCount > 0 ? inboxCount.toLocaleString() : undefined,
        link: { to: "/inbox" },
      },
      isOwner &&
        !!stats?.videoMissing && {
          key: "missing",
          label: "Missing files",
          group: "Do",
          keywords: "health broken",
          detail: stats.videoMissing.toLocaleString(),
          warn: true,
          link: { to: "/missing" },
        },
      isOwner && {
        key: "scan",
        label: "Scan library",
        group: "Do",
        keywords: "rescan refresh",
        detail: scanDetail,
        warn: scan?.status === "failed",
        run: actions.scan,
      },
      { key: "search", label: "Search", group: "Do", keywords: "find", detail: "⌘K", run: openSearch },
      { key: "focus", label: "Focus mode", group: "Do", detail: "⌘F", run: actions.toggleFocus },
      {
        key: "discreet",
        label: "Discreet mode",
        group: "Do",
        keywords: "privacy blur hide",
        detail: actions.discreet ? "on" : "off",
        run: actions.toggleDiscreet,
      },
      { key: "appearance", label: "Appearance", group: "Do", keywords: "theme colours look", run: actions.openAppearance },
      { key: "help", label: "Help & shortcuts", group: "Do", keywords: "keyboard keys", link: { to: "/help" } },

      { key: "settings-personal", label: "Personal", group: "Settings", keywords: "account profile password", link: { to: "/settings", search: { tab: "personal" } } },
      { key: "settings-disguise", label: "Disguise", group: "Settings", keywords: "decoy panic hide lock cover fake", link: { to: "/settings", search: { tab: "disguise" } } },
      isOwner && { key: "settings-library", label: "Library settings", group: "Settings", keywords: "folders health", link: { to: "/settings", search: { tab: "library" } } },
      isOwner && { key: "settings-backup", label: "Backup & data", group: "Settings", keywords: "restore export", link: { to: "/settings", search: { tab: "backup" } } },
      isOwner && { key: "settings-network", label: "Network", group: "Settings", keywords: "lan remote", link: { to: "/settings", search: { tab: "network" } } },
    ] satisfies (Entry | false)[]
  ).filter((e): e is Entry => !!e) as Entry[];

  const byKey = new Map(entries.map((e) => [e.key, e]));
  const recentEntries = recent.map((key) => byKey.get(key)).filter((e): e is Entry => !!e);
  const trimmed = query.trim();
  const results = match(entries, trimmed);
  // A query is always answerable: past the pages, it searches the library.
  const searchLibrary: Entry | null = trimmed
    ? {
        key: "search-library",
        label: `Search the library for “${trimmed}”`,
        group: "Library",
        link: { to: "/browse", search: { q: trimmed } },
      }
    : null;
  const shown = trimmed ? [...results, ...(searchLibrary ? [searchLibrary] : [])] : [];
  const activeIndex = Math.min(active, Math.max(0, shown.length - 1));

  function choose(entry: Entry) {
    if (entry.key !== "search-library") recordRecent(entry.key);
    onClose();
    if ("run" in entry) entry.run();
    else void navigate(entry.link);
  }

  function onKeyDown(event: React.KeyboardEvent) {
    if (event.key === "Escape") {
      // Stopped here so closing this doesn't also close a video behind it.
      event.stopPropagation();
      if (query) setQuery("");
      else onClose();
      return;
    }
    if (!shown.length) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = (activeIndex + (event.key === "ArrowDown" ? 1 : -1) + shown.length) % shown.length;
      setActive(next);
      listRef.current?.children[next]?.scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter" && event.target === inputRef.current) {
      event.preventDefault();
      const entry = shown[activeIndex];
      if (entry) choose(entry);
    }
  }

  const backupStale = isBackupStale(stats?.lastBackup);

  return (
    <Portal>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Jump anywhere in Arc Light"
        onKeyDown={onKeyDown}
        onClick={(event) => {
          // A click on empty space closes, as does picking anything.
          const target = event.target as Element;
          if (target.closest("a, button") || !target.closest("[data-launcher-content]")) onClose();
        }}
        className="animate-fade-in fixed inset-0 z-[55] overflow-y-auto overscroll-contain bg-background/90 backdrop-blur-2xl"
      >
        <button
          type="button"
          aria-label="Close"
          className="fixed right-3 top-3 z-10 flex size-10 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground md:right-6 md:top-5"
        >
          <X className="size-5" />
        </button>

        <div className="mx-auto max-w-6xl px-6 pb-20 pt-[10vh] md:px-14 md:pt-[14vh]">
          {/* The field: no box, just the words and a line of the accent. */}
          <div data-launcher-content className="relative">
            <label className="flex items-center gap-4 md:gap-6">
              <Search aria-hidden className="size-7 shrink-0 text-primary md:size-10" />
              <span className="sr-only">Jump to a page, action or setting</span>
              <input
                ref={inputRef}
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setActive(0);
                }}
                placeholder="Jump to…"
                role="combobox"
                aria-expanded={shown.length > 0}
                aria-controls="launcher-results"
                aria-activedescendant={shown.length ? `launcher-${shown[activeIndex]?.key}` : undefined}
                autoComplete="off"
                spellCheck={false}
                className="w-full min-w-0 bg-transparent text-4xl font-semibold tracking-tight text-foreground caret-primary placeholder:text-foreground/25 focus:outline-none md:text-7xl"
              />
            </label>
            <span
              aria-hidden
              className="mt-4 block h-px bg-gradient-to-r from-primary/80 via-primary/20 to-transparent md:mt-6"
            />
            <p className="mt-3 hidden text-xs text-muted-foreground md:block">
              <kbd className="font-sans">↑↓</kbd> to move · <kbd className="font-sans">Enter</kbd> to open ·{" "}
              <kbd className="font-sans">Esc</kbd> to {query ? "clear" : "close"}
            </p>
          </div>

          {trimmed ? (
            <ul
              ref={listRef}
              id="launcher-results"
              role="listbox"
              aria-label="Results"
              data-launcher-content
              className="mt-10 space-y-1 md:mt-14"
            >
              {shown.map((entry, index) => (
                <li
                  key={entry.key}
                  id={`launcher-${entry.key}`}
                  role="option"
                  aria-selected={index === activeIndex}
                  onMouseMove={() => setActive(index)}
                >
                  <button
                    type="button"
                    tabIndex={-1}
                    onClick={(event) => {
                      event.stopPropagation();
                      choose(entry);
                    }}
                    className={cn(
                      "group relative flex w-full items-baseline gap-4 py-2 pl-6 text-left text-2xl font-semibold tracking-tight transition-colors md:text-4xl",
                      index === activeIndex ? "text-foreground" : "text-foreground/45",
                    )}
                  >
                    <span
                      aria-hidden
                      className={cn(
                        "absolute left-0 top-1/2 h-[60%] w-1 -translate-y-1/2 rounded-full bg-primary transition-opacity",
                        index === activeIndex ? "opacity-100" : "opacity-0",
                      )}
                    />
                    <span className="min-w-0 truncate">{entry.label}</span>
                    {entry.detail !== undefined && (
                      <span
                        className={cn(
                          "shrink-0 text-sm font-normal tracking-normal tabular-nums",
                          entry.warn ? "text-amber-400" : "text-muted-foreground",
                        )}
                      >
                        {entry.detail}
                      </span>
                    )}
                    <span className="ml-auto hidden shrink-0 text-[11px] font-normal uppercase tracking-[0.25em] text-muted-foreground md:inline">
                      {entry.key === "search-library" ? (
                        <ArrowRight className="size-5" />
                      ) : (
                        entry.group
                      )}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <>
              {recentEntries.length > 0 && (
                <section data-launcher-content className="mt-10 flex flex-wrap items-baseline gap-x-6 gap-y-2 md:mt-14">
                  <h2 className="text-[11px] uppercase tracking-[0.3em] text-primary">Recent</h2>
                  {recentEntries.map((entry) => (
                    <EntryLink key={entry.key} entry={entry} onChoose={choose} size="small" />
                  ))}
                </section>
              )}

              <div className="mt-12 grid gap-x-10 gap-y-10 sm:grid-cols-2 md:mt-16 lg:grid-cols-5">
                {GROUPS.map((group, index) => (
                  <section
                    key={group}
                    data-launcher-content
                    className="animate-fade-up motion-reduce:animate-none"
                    style={{ animationDelay: `${index * 40}ms` }}
                  >
                    <h2 className="mb-3 text-[11px] uppercase tracking-[0.3em] text-primary">{group}</h2>
                    <ul className="space-y-1">
                      {entries
                        .filter((entry) => entry.group === group)
                        .map((entry) => (
                          <li key={entry.key}>
                            <EntryLink entry={entry} onChoose={choose} />
                          </li>
                        ))}
                    </ul>
                    {group === "Settings" && isOwner && stats && (
                      <p className={cn("mt-4 text-sm", backupStale ? "text-amber-400" : "text-muted-foreground")}>
                        {stats.lastBackup ? `Backed up ${since(stats.lastBackup)}` : "Never backed up"}
                      </p>
                    )}
                  </section>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </Portal>
  );
}

function EntryLink({
  entry,
  onChoose,
  size = "large",
}: {
  entry: Entry;
  onChoose: (entry: Entry) => void;
  size?: "large" | "small";
}) {
  const className = cn(
    "group inline-flex max-w-full items-baseline gap-2.5 text-left font-semibold tracking-tight text-foreground/60 transition-colors hover:text-foreground focus-visible:text-foreground focus-visible:outline-none",
    size === "large" ? "text-xl md:text-2xl" : "text-lg",
  );
  const content = (
    <>
      <span className="min-w-0 truncate">{entry.label}</span>
      {entry.detail !== undefined && (
        <span
          className={cn(
            "min-w-0 shrink truncate text-xs font-normal tracking-normal tabular-nums",
            entry.warn ? "text-amber-400" : "text-muted-foreground group-hover:text-foreground/70",
          )}
        >
          {entry.detail}
        </span>
      )}
    </>
  );

  if ("run" in entry) {
    return (
      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          onChoose(entry);
        }}
        className={className}
      >
        {content}
      </button>
    );
  }
  // A real link, so middle-click and "open in new tab" still work. It is
  // remembered as recent here; the launcher's own click handler closes it.
  return (
    <Link
      {...entry.link}
      onClick={() => recordRecent(entry.key)}
      className={className}
      activeOptions={{ exact: true, includeSearch: true }}
      activeProps={{ className: "text-foreground" }}
    >
      {content}
    </Link>
  );
}
