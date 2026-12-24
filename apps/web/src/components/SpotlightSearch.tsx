// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { playAllBestBits } from "@/lib/bestBits";
import { useQueue } from "@/lib/queue";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import {
  Aperture,
  NotebookPen,
  BookOpen,
  Clapperboard,
  Clock,
  EyeOff,
  Flame,
  FolderTree,
  Focus,
  Heart,
  Home,
  Images,
  Inbox,
  Library,
  ListVideo,
  Map as MapIcon,
  Newspaper,
  Search as SearchIcon2,
  Tag,
  TriangleAlert,
  Palette,
  Play,
  RefreshCw,
  Search,
  Settings,
  Shield,
  Sparkles,
  Target,
  Tv,
  Users,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { Portal } from "./Portal";
import { useToast } from "@/lib/toast";
import { SurpriseMe } from "./SurpriseMe";
import { useAppActions } from "./appActions";
import { readRecentSearches, recordRecentSearch } from "@/lib/recentSearches";
import {
  ItemRowContent,
  PerformerRowContent,
  rowTarget,
  useSuggestionRows,
  type Row,
} from "./searchRows";
import { useFocusTrap } from "@/lib/useFocusTrap";
import { useIsOwner } from "@/lib/profile";
import { useQuery } from "@tanstack/react-query";
import { qk } from "@/lib/queryKeys";
import { EMPTY_THREAD, fetchAiStatus, type AskThread } from "@/lib/aiApi";
import { AskPanel } from "./AskPanel";
import { PhotoLightbox } from "./PhotoLightbox";
import { MomentRowContent, PhotoRowContent } from "./visualRows";
import type { PhotoHit } from "@/lib/visualApi";

/**
 * Search from anywhere, Spotlight-style.
 *
 * The header field already does live suggestions, but it's a small box at the
 * top of the page you have to aim at. This is the same search with the
 * keyboard as the way in and the results given room — the two share their
 * fetching and row rendering, so a match looks the same in both.
 */
/**
 * Opens the palette from elsewhere — the header button.
 *
 * An event rather than lifted state: this component is mounted once in the
 * shell and the button lives in the header, so sharing a boolean would mean a
 * context provider wrapping the whole app to carry it.
 */
const OPEN_EVENT = "media-server:open-search";
const PLAY_EVENT = "media-server:play-item";

export function openSpotlight(): void {
  window.dispatchEvent(new Event(OPEN_EVENT));
}

type CommandItem = {
  id: string;
  label: string;
  group: "Actions" | "Navigate";
  shortcut?: string;
  /** More words it answers to, besides its label. */
  keywords?: string;
  /** Only found by typing: kept out of the opening list so it stays short. */
  more?: boolean;
  icon: LucideIcon;
  run: () => void;
};

/** A row that shows a video (found by name or by meaning). */
function isVideoRow(row: Row): boolean {
  return row.kind === "item" || row.kind === "meaning";
}

/**
 * The heading a row sits under. Videos found by name and by meaning share
 * one: to the person searching they are simply videos. The plain-text
 * "Search for …" row closes the list without a heading.
 */
function sectionOf(row: Row): string | null {
  if (row.kind === "performer") return "Muses";
  if (row.kind === "studio") return "Studios";
  if (isVideoRow(row)) return "Videos";
  if (row.kind === "moment") return "Moments";
  if (row.kind === "photo") return "Photos";
  return null;
}

export function SpotlightSearch() {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const [active, setActive] = useState(0);
  const [surprise, setSurprise] = useState(false);
  // Photos found by visual search, open in the viewer.
  const [viewer, setViewer] = useState<{ photos: PhotoHit[]; index: number } | null>(null);
  const [recents, setRecents] = useState<string[]>(readRecentSearches);
  // Search or Ask. Kept when the palette closes, so ⌘K reopens where it was
  // left — and so is the Ask thread, so opening a video from an answer and
  // coming back finds the conversation as it was.
  const [mode, setMode] = useState<"search" | "ask">("search");
  const [thread, setThread] = useState<AskThread>(EMPTY_THREAD);
  // What was typed in Search before switching, carried into the Ask box.
  const [askDraft, setAskDraft] = useState("");
  const navigate = useNavigate();
  const listRef = useRef<HTMLUListElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, open);
  const actions = useAppActions();
  const { toast } = useToast();
  const queue = useQueue();

  // Scanning is library management: the owner profile's.
  const isOwner = useIsOwner();
  const commands = useMemo<CommandItem[]>(
    () => ([
      {
        id: "resume",
        label: "Resume last video",
        group: "Actions",
        shortcut: "R",
        icon: Play,
        run: async () => {
          let id: number | undefined;
          try {
            const response = await fetch("/api/continue-watching");
            if (!response.ok) throw new Error(String(response.status));
            const data = (await response.json()) as { items?: { id: number }[] };
            id = data.items?.[0]?.id;
          } catch {
            toast({ title: "Couldn't load your last video", variant: "error" });
            return;
          }
          if (id) {
            window.dispatchEvent(
              new CustomEvent(PLAY_EVENT, { detail: { id, resume: true } }),
            );
          }
        },
      },
      {
        id: "surprise",
        label: "Surprise me",
        group: "Actions",
        shortcut: "S",
        icon: Sparkles,
        // Opens the constrained picker rather than navigating. A blind jump
        // into an unfiltered library is the version §7 explicitly rules out.
        run: () => setSurprise(true),
      },
      {
        id: "best-bits",
        label: "Play best bits",
        group: "Actions",
        icon: Sparkles,
        keywords: "best bits favourite chapters replayed hottest clips hands-free",
        run: () =>
          void playAllBestBits(queue).then((played) => {
            if (!played) toast({ title: "No best bits yet — favourite a chapter or mark a moment hot" });
          }),
      },
      {
        id: "favorites",
        label: "Open favorites",
        icon: Heart,
        group: "Actions",
        run: () =>
          void navigate({ to: "/browse", search: { favorite: "true" } }),
      },
      {
        id: "unwatched",
        label: "Open unwatched",
        icon: EyeOff,
        group: "Actions",
        run: () =>
          void navigate({ to: "/browse", search: { watched: "false" } }),
      },
      {
        id: "cinema",
        label: "Toggle cinema mode",
        icon: Clapperboard,
        group: "Actions",
        // Cinema mode belongs to the player, so this is only meaningful with
        // something playing — the modal's own handler ignores it otherwise.
        run: () =>
          window.dispatchEvent(
            new KeyboardEvent("keydown", { key: "c", bubbles: true }),
          ),
      },
      {
        id: "scan",
        label: "Sync library",
        shortcut: "⇧S",
        icon: RefreshCw,
        group: "Actions",
        run: actions.scan,
      },
      {
        id: "discreet",
        label: "Toggle discreet mode",
        icon: Shield,
        group: "Actions",
        run: actions.toggleDiscreet,
      },
      {
        id: "focus",
        label: "Toggle focus mode",
        shortcut: "⌘F",
        icon: Focus,
        group: "Actions",
        run: actions.toggleFocus,
      },
      {
        id: "appearance",
        label: "Appearance",
        icon: Palette,
        group: "Actions",
        run: actions.openAppearance,
      },
      {
        id: "home",
        label: "Home",
        group: "Navigate",
        icon: Home,
        run: () => void navigate({ to: "/" }),
      },
      {
        id: "library",
        label: "Library",
        group: "Navigate",
        icon: Library,
        run: () => void navigate({ to: "/browse", search: {} }),
      },
      {
        id: "performers",
        label: "Muses",
        group: "Navigate",
        icon: Users,
        run: () => void navigate({ to: "/performers" }),
      },
      {
        id: "studios",
        label: "Studios",
        group: "Navigate",
        icon: Aperture,
        run: () => void navigate({ to: "/studios" }),
      },
      {
        id: "feed",
        label: "Feed",
        group: "Navigate",
        icon: Newspaper,
        keywords: "new following follow release released calendar coming out",
        run: () => void navigate({ to: "/feed" }),
      },
      {
        id: "settings",
        label: "Settings",
        group: "Navigate",
        icon: Settings,
        run: () => void navigate({ to: "/settings" }),
      },
      // Every other place in the app, found by typing its name: what the
      // launcher used to list.
      ...(
        [
          { id: "map", label: "Map", icon: MapIcon, keywords: "library map regions similar explore unexplored", link: { to: "/map" } },
          { id: "albums", label: "Albums", icon: Images, keywords: "photos pictures", link: { to: "/albums" } },
          { id: "series", label: "Series", icon: ListVideo, keywords: "episodes", link: { to: "/series" } },
          { id: "tags", label: "Tags", icon: Tag, keywords: "categories moods", link: { to: "/tags" } },
          { id: "wanted", label: "Wanted", icon: SearchIcon2, keywords: "missing stashdb scenes don't have collect hunt", link: { to: "/wanted" } },
          { id: "channels", label: "Channels", icon: Tv, keywords: "tv live television channel surf guide hands-free", link: { to: "/channels" } },
          { id: "peep", label: "Peep wall", icon: Tv, keywords: "peep wall grid previews loops keyhole", link: { to: "/channels", search: { view: "wall" } } },
          { id: "moments", label: "Moments", icon: Tv, keywords: "moments feed swipe clips short scroll tiktok reels", link: { to: "/channels", search: { view: "moments" } } },
          { id: "quests", label: "Weekly quests", icon: Target, keywords: "quests challenges goals week", link: { to: "/sins", hash: "quests" } },
          { id: "sins", label: "Sins", icon: Flame, keywords: "stats statistics numbers wrapped season rank level trials trophies", link: { to: "/sins" } },
          { id: "diary", label: "Activity", icon: NotebookPen, keywords: "diary activity history log", link: { to: "/diary" } },
          { id: "guide", label: "Guide", icon: BookOpen, keywords: "help shortcuts keyboard keys how", link: { to: "/guide" } },
          { id: "settings-personal", label: "Personal settings", icon: Settings, keywords: "account profile password", link: { to: "/settings", search: { tab: "personal" } } },
          { id: "settings-disguise", label: "Disguise", icon: Shield, keywords: "decoy panic hide lock cover fake", link: { to: "/settings", search: { tab: "disguise" } } },
        ] as const
      ).map(({ id, label, icon, keywords, link }): CommandItem => ({
        id,
        label,
        group: "Navigate",
        icon,
        keywords,
        more: true,
        run: () => void navigate(link),
      })),
      ...(isOwner
        ? (
            [
              { id: "inbox", label: "Inbox", icon: Inbox, keywords: "new files organise", link: { to: "/inbox" } },
              { id: "folders", label: "Folders on disk", icon: FolderTree, keywords: "folder tree hdd drive disk files paths directories structure", link: { to: "/folders" } },
              { id: "missing", label: "Missing files", icon: TriangleAlert, keywords: "health broken", link: { to: "/missing" } },
              { id: "settings-library", label: "Library settings", icon: Settings, keywords: "folders health", link: { to: "/settings", search: { tab: "library" } } },
              { id: "settings-backup", label: "Backup & data", icon: Settings, keywords: "restore export", link: { to: "/settings", search: { tab: "backup" } } },
              { id: "settings-network", label: "Network", icon: Settings, keywords: "lan remote", link: { to: "/settings", search: { tab: "network" } } },
            ] as const
          ).map(({ id, label, icon, keywords, link }): CommandItem => ({
            id,
            label,
            group: "Navigate",
            icon,
            keywords,
            more: true,
            run: () => void navigate(link),
          }))
        : []),
    ] satisfies CommandItem[]).filter((command) => isOwner || command.id !== "scan"),
    [actions, navigate, toast, isOwner, queue],
  );

  // Whether Ask is offered: AI on and the chat model installed. Checked when
  // the palette opens; with it off the palette is exactly Search, as before.
  const { data: aiStatus } = useQuery({
    queryKey: qk.ai.status,
    queryFn: fetchAiStatus,
    enabled: open,
    staleTime: 60_000,
  });
  const askOffered = aiStatus?.ask === true;
  const { rows, ready } = useSuggestionRows(value, { visual: aiStatus?.visual === true });
  const asking = askOffered && mode === "ask";

  function switchMode(next: "search" | "ask", carry = "") {
    if (next === "ask" && !askOffered) return;
    setMode(next);
    setValue(next === "search" ? carry : "");
    if (next === "ask" && carry) setAskDraft(carry);
  }

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey)
        return;
      if (event.code !== "KeyK") return;
      // Chrome puts its address bar on this too; preventDefault is what stops
      // the omnibox opening over the top of us.
      event.preventDefault();
      setOpen((o) => !o);
    }
    function onOpen() {
      setOpen(true);
    }

    // Capture, so the shortcut fires from inside a text field too.
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener(OPEN_EVENT, onOpen);
    };
  }, []);

  // A fresh query each time it opens: reopening to find something else and
  // being handed the last search is worse than an empty box.
  useEffect(() => {
    if (!open) {
      setValue("");
      setActive(0);
      setAskDraft("");
    }
  }, [open]);

  const needle = value.trim().toLowerCase();
  const visibleCommands = needle
    ? commands.filter((command) =>
        `${command.label} ${command.keywords ?? ""}`.toLowerCase().includes(needle),
      )
    : commands.filter((command) => !command.more);
  const entries = value.trim() ? rows : [];
  const totalEntries = visibleCommands.length + entries.length;

  // The highlight is an index into a list that changes as you type, so it has
  // to go back to the top whenever the results do.
  useEffect(() => setActive(0), [rows.length, visibleCommands.length]);

  // Keeps the highlighted row on screen when arrowing past the fold.
  useEffect(() => {
    const node = listRef.current?.children[active];
    node?.scrollIntoView({ block: "nearest" });
  }, [active]);

  function chooseCommand(command: CommandItem) {
    setOpen(false);
    void command.run();
  }

  function choose(row: Row) {
    setOpen(false);
    // Recorded on the way out rather than as you type, so the list holds
    // searches you ran and not every prefix on the way to one.
    setRecents(recordRecentSearch(value));
    // Found by meaning, not by name: searching its title would lose the very
    // match that surfaced it, so it opens the video itself.
    if (row.kind === "meaning") {
      void navigate({ to: "/watch/$itemId", params: { itemId: String(row.item.id) }, search: {} });
      return;
    }
    // A moment opens its video at that second.
    if (row.kind === "moment") {
      void navigate({
        to: "/watch/$itemId",
        params: { itemId: String(row.moment.id) },
        search: { autoplay: true, t: row.moment.atSeconds || undefined },
      });
      return;
    }
    // A photo opens in the viewer, with the other photos found beside it.
    if (row.kind === "photo") {
      const photos = rows.flatMap((r) => (r.kind === "photo" ? [r.photo] : []));
      setViewer({ photos, index: Math.max(0, photos.findIndex((p) => p.id === row.photo.id)) });
      return;
    }
    void navigate({ to: "/browse", search: rowTarget(row) });
  }

  function runQuery(query: string) {
    setOpen(false);
    setRecents(recordRecentSearch(query));
    void navigate({ to: "/browse", search: { q: query } });
  }

  function onKeyDown(event: React.KeyboardEvent) {
    if (event.key === "Tab" && askOffered && !event.shiftKey) {
      event.preventDefault();
      switchMode("ask", value.trim());
      return;
    }
    if (event.key === "Escape") {
      // Stopped here so closing this doesn't also close a video behind it.
      event.stopPropagation();
      setOpen(false);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((i) => (totalEntries ? (i + 1) % totalEntries : 0));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((i) =>
        totalEntries ? (i - 1 + totalEntries) % totalEntries : 0,
      );
    } else if (event.key === "Enter") {
      event.preventDefault();
      // Falls back to the plain query when nothing is highlighted yet, so
      // typing and hitting Enter always does something.
      const command = visibleCommands[active];
      const row = entries[active - visibleCommands.length];
      if (command) chooseCommand(command);
      else if (row) choose(row);
      else if (value.trim()) runQuery(value.trim());
    }
  }

  // Rendered outside the `!open` guard: choosing "Surprise me" closes the
  // palette, and a dialog nested inside it would be unmounted by the same
  // click that opened it.
  const surpriseDialog = surprise ? (
    <SurpriseMe onClose={() => setSurprise(false)} />
  ) : null;
  // Outside the guard for the same reason: choosing a photo closes the palette.
  const photoViewer = viewer ? (
    <PhotoLightbox
      photos={viewer.photos}
      index={viewer.index}
      onIndexChange={(index) => setViewer((v) => (v ? { ...v, index } : v))}
      onClose={() => setViewer(null)}
      showAlbumLink
    />
  ) : null;

  if (!open) return (
    <>
      {surpriseDialog}
      {photoViewer}
    </>
  );

  return (
    <>
      {surpriseDialog}
      {photoViewer}
    <Portal>
      <div
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) setOpen(false);
        }}
        // Sits above the page but below the discreet-mode prompt: that one is
        // the only way out of a mode, and nothing should cover it.
        className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 p-4 pt-[12vh] backdrop-blur-[2px]"
      >
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-label="Command palette"
          className="w-full max-w-2xl overflow-hidden rounded-xl border border-border bg-card shadow-2xl"
        >
          {askOffered && (
            <div
              role="tablist"
              aria-label="Search or Ask"
              className="flex items-center gap-1 border-b border-border px-3 pt-2"
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.stopPropagation();
                  setOpen(false);
                }
              }}
            >
              {(["search", "ask"] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  role="tab"
                  aria-selected={(tab === "ask") === asking}
                  onClick={() => switchMode(tab)}
                  className={cn(
                    "-mb-px border-b-2 px-3 pb-2 text-sm font-medium transition-colors",
                    (tab === "ask") === asking
                      ? "border-primary text-foreground"
                      : "border-transparent text-muted-foreground hover:text-foreground",
                  )}
                >
                  {tab === "search" ? "Search" : "Ask"}
                </button>
              ))}
              <kbd className="ml-auto mb-2 rounded border border-border px-1.5 py-0.5 text-[10px] text-muted-foreground">
                Tab
              </kbd>
            </div>
          )}

          {asking ? (
            <div
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.stopPropagation();
                  setOpen(false);
                } else if (event.key === "Tab" && !event.shiftKey && (event.target as HTMLElement).tagName === "TEXTAREA") {
                  event.preventDefault();
                  switchMode("search");
                }
              }}
            >
              <AskPanel
                key={askDraft}
                thread={thread}
                setThread={setThread}
                saving={aiStatus?.saving !== false}
                initialDraft={askDraft}
                onClose={() => setOpen(false)}
                onOpenPhotos={(photos, index) => {
                  setOpen(false);
                  setViewer({ photos, index });
                }}
              />
            </div>
          ) : (
          <>
          <div className="flex items-center gap-3 border-b border-border px-4">
            <Search className="size-5 shrink-0 text-muted-foreground" />
            <input
              value={value}
              autoFocus
              onChange={(event) => {
                // A leading "?" means a question: straight into Ask with it.
                if (askOffered && event.target.value.startsWith("?")) {
                  switchMode("ask", event.target.value.slice(1).trimStart());
                  return;
                }
                setValue(event.target.value);
              }}
              onKeyDown={onKeyDown}
              placeholder={askOffered ? "Search or run a command… (? to ask)" : "Search or run a command…"}
              className="w-full bg-transparent py-4 text-base outline-none placeholder:text-muted-foreground"
            />
            <kbd className="shrink-0 rounded border border-border px-1.5 py-0.5 text-[10px] text-muted-foreground">
              Esc
            </kbd>
          </div>

          {!value.trim() && recents.length > 0 && (
            <div className="border-b border-border px-1.5 py-2">
              <div className="px-2.5 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/70">
                Recent searches
              </div>
              {/* Outside the arrow-key list on purpose. These are shortcuts
                  you click, and folding them into the keyboard order would
                  push the commands down the list every time you searched. */}
              <div className="flex flex-wrap gap-1 px-2.5 pt-1">
                {recents.map((query) => (
                  <button
                    key={query}
                    type="button"
                    onClick={() => runQuery(query)}
                    className="flex items-center gap-1.5 rounded-full bg-secondary/70 px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
                  >
                    <Clock className="size-3" />
                    {query}
                  </button>
                ))}
              </div>
            </div>
          )}

          {(!value.trim() || ready || visibleCommands.length > 0) && (
            <ul ref={listRef} className="max-h-[60vh] overflow-y-auto p-1.5">
              {visibleCommands.map((command, index) => (
                <li key={command.id}>
                  {(index === 0 ||
                    visibleCommands[index - 1]?.group !== command.group) && (
                    <div className="px-2.5 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/70">
                      {command.group}
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => chooseCommand(command)}
                    onMouseMove={() => setActive(index)}
                    className={cn(
                      "flex w-full items-center gap-3 rounded-md px-2.5 py-2 text-left text-sm transition-colors",
                      active === index ? "bg-accent" : "hover:bg-accent/50",
                    )}
                  >
                    <command.icon className="size-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate">
                      {command.label}
                    </span>
                    {command.shortcut && (
                      <kbd className="rounded border border-border px-1.5 py-0.5 text-[10px] text-muted-foreground">
                        {command.shortcut}
                      </kbd>
                    )}
                  </button>
                </li>
              ))}
              {entries.map((row, index) => (
                <li
                  key={`${row.kind}-${row.label}-${index}`}
                  // A line in the accent colour between one video and the
                  // next, fading out at both ends, so rows with a
                  // description and tags don't run together.
                  className={cn(
                    isVideoRow(row) &&
                      index > 0 &&
                      isVideoRow(entries[index - 1]) &&
                      "relative mt-1 pt-1 before:absolute before:inset-x-0 before:top-0 before:h-px before:bg-gradient-to-r before:from-transparent before:via-primary/80 before:to-transparent",
                  )}
                >
                  {/* The heading lives inside its section's first row rather
                      than in a row of its own: the list's children are matched to
                      the highlighted index, which a heading row would shift. */}
                  {sectionOf(row) &&
                    (index === 0 || sectionOf(entries[index - 1]) !== sectionOf(row)) && (
                      <div
                        className={cn(
                          "px-2.5 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/70",
                          index > 0 && "pt-3",
                        )}
                      >
                        {sectionOf(row)}
                      </div>
                    )}
                  <button
                    type="button"
                    onClick={() => choose(row)}
                    // Highlight follows the pointer as well as the keyboard,
                    // so the two never disagree about what Enter would open.
                    onMouseMove={() =>
                      setActive(visibleCommands.length + index)
                    }
                    className={cn(
                      "flex w-full items-center gap-3 rounded-md px-2.5 py-2 text-left text-sm transition-colors",
                      active === visibleCommands.length + index
                        ? "bg-accent"
                        : "hover:bg-accent/50",
                    )}
                  >
                    {row.kind === "performer" && (
                      <PerformerRowContent performer={row.performer} />
                    )}
                    {(row.kind === "item" || row.kind === "meaning") && (
                      <ItemRowContent item={row.item} />
                    )}
                    {row.kind === "moment" && <MomentRowContent moment={row.moment} />}
                    {row.kind === "photo" && <PhotoRowContent photo={row.photo} />}
                    {row.kind === "studio" && (
                      <span className="min-w-0 flex-1 truncate font-medium">
                        {row.label}
                      </span>
                    )}
                    {row.kind === "query" && (
                      <span className="min-w-0 flex-1 truncate text-muted-foreground">
                        Search for “{row.label}”
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
          </>
          )}
        </div>
      </div>
    </Portal>
    </>
  );
}
