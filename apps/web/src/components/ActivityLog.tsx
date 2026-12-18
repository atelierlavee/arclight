// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useQuery } from "@tanstack/react-query";
import {
  Archive,
  Bookmark,
  Database,
  Droplets,
  Eye,
  EyeOff,
  FileEdit,
  FilePlus2,
  FolderHeart,
  FolderSync,
  Heart,
  Inbox,
  KeyRound,
  Library,
  Lock,
  Settings,
  Shield,
  StickyNote,
  Tag,
  Trophy,
  User,
  UserCircle,
} from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { qk } from "@/lib/queryKeys";
import { openDetails } from "@/lib/appEvents";
import { thumbnailUrl } from "@/lib/mediaItemApi";

type ActivityEvent = {
  id: number;
  type: string;
  message: string;
  metadata: Record<string, unknown> | null;
  mediaItemId: number | null;
  /** The item's thumbnail version, when the event is about one. */
  thumbnailFile?: string | null;
  createdAt: string;
};

const TYPE_CONFIG: Record<
  string,
  { icon: typeof Archive; label: string; color: string }
> = {
  add: { icon: FilePlus2, label: "Added", color: "text-green-400" },
  watch: { icon: Eye, label: "Watched", color: "text-blue-400" },
  edit: { icon: FileEdit, label: "Edited", color: "text-amber-400" },
  tag: { icon: Tag, label: "Tags", color: "text-purple-400" },
  performer: { icon: User, label: "Performers", color: "text-pink-400" },
  hide: { icon: EyeOff, label: "Hidden", color: "text-muted-foreground" },
  vault: { icon: Lock, label: "Vault", color: "text-rose-400" },
  scan: { icon: FolderSync, label: "Scans", color: "text-cyan-400" },
  backup: { icon: Archive, label: "Backups", color: "text-orange-400" },
  library: { icon: Database, label: "Library", color: "text-teal-400" },
  cache: { icon: Database, label: "Cache", color: "text-muted-foreground" },
  privacy: { icon: Shield, label: "Privacy", color: "text-rose-400" },
  metadata: { icon: Library, label: "Organised", color: "text-amber-400" },
  collection: {
    icon: FolderHeart,
    label: "Collection",
    color: "text-indigo-400",
  },
  o: { icon: Droplets, label: "O", color: "text-sky-400" },
  bookmark: { icon: Bookmark, label: "Bookmark", color: "text-blue-400" },
  note: { icon: StickyNote, label: "Note", color: "text-yellow-400" },
  inbox: { icon: Inbox, label: "Inbox", color: "text-emerald-400" },
  follow: { icon: Heart, label: "Following", color: "text-pink-400" },
  account: { icon: KeyRound, label: "Account", color: "text-rose-400" },
  profile: { icon: UserCircle, label: "Profile", color: "text-violet-400" },
  settings: { icon: Settings, label: "Settings", color: "text-muted-foreground" },
  achievement: { icon: Trophy, label: "Achievement", color: "text-amber-300" },
};

/** The filters are groups of event types, sent comma-separated. */
const FILTER_TABS = [
  { key: undefined as string | undefined, label: "All" },
  { key: "watch,o,bookmark,note", label: "Watching" },
  { key: "add", label: "Added" },
  {
    key: "edit,tag,performer,hide,metadata,collection,inbox,follow",
    label: "Edits",
  },
  { key: "scan,library,cache,backup", label: "Library" },
  { key: "account,privacy,vault,profile", label: "Security" },
  { key: "settings,achievement", label: "Settings" },
];

/** Events drawn before "Show more"; the rest of the 500 fetched wait behind it. */
const PAGE = 25;

async function fetchActivity(
  type?: string,
): Promise<{ events: ActivityEvent[] }> {
  const params = new URLSearchParams();
  params.set("limit", "500");
  if (type) params.set("type", type);
  const response = await fetch(`/api/activity?${params}`);
  if (!response.ok)
    throw new Error(`Activity request failed: ${response.status}`);
  return response.json();
}

/** "Today", "Yesterday", then a short date — the year only when it isn't this one. */
function dayLabel(date: Date): string {
  const today = new Date();
  const startOf = (d: Date) =>
    new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diff = Math.round((startOf(today) - startOf(date)) / 86_400_000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  return date.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: date.getFullYear() === today.getFullYear() ? undefined : "numeric",
  });
}

function groupByDay(
  events: ActivityEvent[],
): { day: string; events: ActivityEvent[] }[] {
  const groups: Map<string, ActivityEvent[]> = new Map();
  for (const event of events) {
    const key = dayLabel(new Date(event.createdAt));
    const list = groups.get(key);
    if (list) list.push(event);
    else groups.set(key, [event]);
  }
  return Array.from(groups, ([day, events]) => ({ day, events }));
}

function timeOnly(dateStr: string): string {
  return new Intl.DateTimeFormat(undefined, { timeStyle: "short" }).format(
    new Date(dateStr),
  );
}

/**
 * The server writes events as sentences — `Edited "Title": studio → "X"`,
 * `Tags on "Title" set to …`. For an item, the quoted title becomes the
 * headline and what follows it the detail; the kind label already says the
 * verb. Anything that doesn't fit that shape stays one line, whole.
 */
function splitMessage(message: string): { title: string; detail: string } {
  const match = /^[^"]*"(.+?)"(?=:|\s|$)(.*)$/s.exec(message);
  if (!match) return { title: message, detail: "" };
  return { title: match[1], detail: match[2].replace(/^\s*:?\s*/, "") };
}

function kindOf(type: string) {
  return (
    TYPE_CONFIG[type] ?? {
      icon: Database,
      label: type,
      color: "text-muted-foreground",
    }
  );
}

type Entry =
  | { key: string; item: true; events: ActivityEvent[] }
  | { key: string; item: false; event: ActivityEvent };

/** The event an entry is headed by: its newest. */
const headOf = (entry: Entry) => (entry.item ? entry.events[0] : entry.event);

/** A day's events with each item's gathered into one entry, placed where its newest one was. */
function groupByItem(events: ActivityEvent[]): Entry[] {
  const entries: Entry[] = [];
  const byItem = new Map<number, ActivityEvent[]>();
  for (const event of events) {
    if (event.mediaItemId === null) {
      entries.push({ key: `e${event.id}`, item: false, event });
      continue;
    }
    const group = byItem.get(event.mediaItemId);
    if (group) group.push(event);
    else {
      const fresh = [event];
      byItem.set(event.mediaItemId, fresh);
      entries.push({ key: `i${event.mediaItemId}`, item: true, events: fresh });
    }
  }
  return entries;
}

/** "2 plays · 5 edits" for a day's heading, or nothing. */
function daySummary(events: ActivityEvent[]): string {
  const plays = events.filter(
    (e) => e.type === "watch" && e.message.startsWith("Played"),
  ).length;
  const edits = events.filter((e) => EDIT_TYPES.has(e.type)).length;
  const added = events.filter((e) => e.type === "add").length;
  return [
    plays && `${plays} ${plays === 1 ? "play" : "plays"}`,
    edits && `${edits} ${edits === 1 ? "edit" : "edits"}`,
    added && `${added} added`,
  ]
    .filter(Boolean)
    .join(" · ");
}

const EDIT_TYPES = new Set([
  "edit",
  "tag",
  "performer",
  "hide",
  "metadata",
  "collection",
  "inbox",
  "follow",
  "note",
  "bookmark",
]);

/** The page's title, at the size every other page uses. */
function Opening() {
  return (
    <header className="mx-auto max-w-[1320px] px-4 pb-8 pt-10 md:px-8 md:pt-14">
      <h1 className="text-4xl font-black leading-[0.95] tracking-tighter sm:text-5xl lg:text-6xl">
        Your{" "}
        <span className="bg-gradient-to-r from-[#ff2d95] to-[#b026ff] bg-clip-text text-transparent">
          diary.
        </span>
      </h1>
      <p className="mt-3 text-base text-muted-foreground md:text-lg">
        Your desires leave a trail.
      </p>
    </header>
  );
}

/** One action inside a grouped row: its kind, what changed, and when. */
function ActionLine({ event }: { event: ActivityEvent }) {
  const kind = kindOf(event.type);
  const { detail } = splitMessage(event.message);
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4 py-1.5">
      <p className="min-w-0 break-words text-sm leading-relaxed">
        <span
          className={cn(
            "mr-2 inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-[0.14em]",
            kind.color,
          )}
        >
          <kind.icon className="size-3" />
          {kind.label}
        </span>
        {detail && (
          <span className="sensitive text-muted-foreground">{detail}</span>
        )}
      </p>
      <time
        dateTime={event.createdAt}
        className="text-xs tabular-nums text-muted-foreground"
      >
        {timeOnly(event.createdAt)}
      </time>
    </li>
  );
}

/**
 * One line in the list: the time, a dot in the event's colour, the kind and
 * what it was about. A video with several actions that day is one row, its
 * actions listed beneath the title.
 */
function Row({ entry }: { entry: Entry }) {
  const head = headOf(entry);
  const kind = kindOf(head.type);
  const grouped = entry.item && entry.events.length > 1;
  const { title, detail } = entry.item
    ? splitMessage(head.message)
    : { title: head.message, detail: "" };
  const itemId = head.mediaItemId;

  const body = (
    <>
      <time
        dateTime={head.createdAt}
        className="pt-0.5 text-sm font-semibold tabular-nums text-muted-foreground"
      >
        {timeOnly(head.createdAt)}
      </time>
      <span className="flex justify-center pt-1.5">
        <span className={cn("size-2.5 rounded-full bg-current", kind.color)} />
      </span>
      <span className="flex min-w-0 items-start gap-4">
        {itemId !== null && (
          <span className="block aspect-video w-28 shrink-0 overflow-hidden rounded-lg bg-muted sm:w-40">
            <img
              src={thumbnailUrl(
                { id: itemId, thumbnailFile: head.thumbnailFile },
                "medium",
              )}
              alt=""
              loading="lazy"
              decoding="async"
              onError={(e) => (e.currentTarget.style.visibility = "hidden")}
              className="size-full object-cover transition-[scale] duration-500 ease-out group-hover:scale-[1.04]"
            />
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span
            className={cn(
              "flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.14em]",
              kind.color,
            )}
          >
            <kind.icon className="size-3" />
            {kind.label}
            {grouped && (
              <span className="font-medium normal-case tracking-normal text-muted-foreground">
                · {entry.events.length} actions
              </span>
            )}
          </span>
          <span
            className={cn(
              "sensitive mt-0.5 block break-words leading-snug text-foreground/90 transition-colors group-hover:text-foreground",
              entry.item ? "text-[15px] font-semibold" : "text-sm",
            )}
          >
            {title}
          </span>
          {detail && !grouped && (
            <span className="sensitive mt-0.5 block break-words text-sm text-muted-foreground">
              {detail}
            </span>
          )}
          {grouped && (
            <ol className="mt-1.5 border-l border-border/60 pl-3">
              {entry.events.map((event) => (
                <ActionLine key={event.id} event={event} />
              ))}
            </ol>
          )}
        </span>
      </span>
    </>
  );

  const grid =
    "group grid w-full grid-cols-[3.25rem_1rem_minmax(0,1fr)] items-start gap-x-3 rounded-xl px-3 py-3.5 text-left";
  return itemId !== null ? (
    <button
      type="button"
      onClick={() => openDetails(itemId)}
      className={cn(grid, "transition-colors hover:bg-accent/35")}
    >
      {body}
    </button>
  ) : (
    <div className={grid}>{body}</div>
  );
}

/**
 * The Activity page: the title with today's numbers, the filters pinned under
 * the top bar, then the log as one list — a line per event, a video's
 * actions that day gathered into one row. A row opens its item.
 */
export function ActivityLog() {
  const [activeType, setActiveType] = useState<string | undefined>(undefined);
  const [shown, setShown] = useState(PAGE);

  const { data, isError, isLoading } = useQuery({
    queryKey: qk.activity.byType(activeType),
    queryFn: () => fetchActivity(activeType),
  });

  const events = data?.events ?? [];
  const days = groupByDay(events.slice(0, shown)).map(
    ({ day, events: dayEvents }) => ({
      day,
      count: dayEvents.length,
      summary: daySummary(dayEvents),
      entries: groupByItem(dayEvents).map((entry) => ({
        ...entry,
        key: `${day}:${entry.key}`,
      })),
    }),
  );
  return (
    <div className="pb-20">
      <Opening />

      <div className="mx-auto max-w-[1320px] px-4 md:px-8">
        <div className="min-w-0 max-w-4xl">
          {/* The filters stay in reach under the slim top bar as the list scrolls. */}
          <div className="sticky top-0 z-20 -mx-4 bg-background/85 px-4 backdrop-blur-xl backdrop-saturate-150 md:top-[60px] md:-mx-0 md:px-0">
            <nav
              aria-label="Filter activity"
              className="scrollbar-hide flex gap-6 overflow-x-auto border-b border-border/50"
            >
              {FILTER_TABS.map((tab) => {
                const on = activeType === tab.key;
                return (
                  <button
                    key={tab.key ?? "all"}
                    type="button"
                    onClick={() => {
                      setActiveType(tab.key);
                      setShown(PAGE);
                    }}
                    aria-pressed={on}
                    className={cn(
                      "relative shrink-0 whitespace-nowrap py-4 text-[15px] font-semibold transition-colors",
                      "after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:rounded-full after:bg-primary after:transition-opacity",
                      on
                        ? "text-foreground after:opacity-100"
                        : "text-muted-foreground after:opacity-0 hover:text-foreground",
                    )}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </nav>
          </div>

          {isLoading ? (
            <div className="mt-6 space-y-5">
              {Array.from({ length: 8 }, (_, i) => (
                <div key={i} className="flex items-center gap-4 px-3">
                  <span className="skeleton block h-4 w-10 rounded" />
                  <span className="skeleton block size-2.5 rounded-full" />
                  <span className="skeleton block h-5 flex-1 rounded" />
                </div>
              ))}
            </div>
          ) : isError ? (
            <p className="mt-10 text-sm text-destructive">
              The activity log is unavailable.
            </p>
          ) : days.length === 0 ? (
            <div className="py-24">
              <p className="text-3xl font-black tracking-tight md:text-5xl">
                A clean record. For now.
              </p>
              <p className="mt-3 max-w-md text-lg text-muted-foreground">
                {activeType
                  ? "Nothing of this kind. Yet."
                  : "Every play, edit, scan and sign-in leaves a mark here, the moment it happens."}
              </p>
            </div>
          ) : (
            <>
              {days.map((d) => (
                <section key={d.day} className="pt-8">
                  <header className="flex flex-wrap items-baseline gap-x-3 px-3 pb-2">
                    <h2 className="text-2xl font-black tracking-tight">
                      {d.day}
                    </h2>
                    <p className="text-xs tabular-nums text-muted-foreground">
                      {d.count} {d.count === 1 ? "event" : "events"}
                      {d.summary && <> · {d.summary}</>}
                    </p>
                  </header>
                  <ol className="space-y-0.5">
                    {d.entries.map((entry) => (
                      <li key={entry.key}>
                        <Row entry={entry} />
                      </li>
                    ))}
                  </ol>
                </section>
              ))}

              {events.length > shown && (
                <div className="px-3 pt-6">
                  <button
                    type="button"
                    onClick={() => setShown((n) => n + PAGE * 2)}
                    className="text-sm font-semibold text-muted-foreground transition-colors hover:text-foreground"
                  >
                    Show {Math.min(PAGE * 2, events.length - shown)} more ·{" "}
                    {events.length - shown} older
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
