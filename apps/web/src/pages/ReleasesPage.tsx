// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Building2, Search, Users, X } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { PageBody } from "@/components/PageBody";
import { PageRibbon } from "@/components/PageRibbon";
import { PerformerAvatar } from "@/components/PerformerAvatar";
import { isTypingTarget } from "@/lib/appEvents";
import { fetchFollowing } from "@/lib/followingApi";
import { useLastSeen } from "@/lib/lastSeen";
import { fetchCalendar, type CalendarScene } from "@/lib/missingScenesApi";
import { performerPortraitUrl } from "@/lib/performerApi";
import { qk } from "@/lib/queryKeys";
import { cn } from "@/lib/utils";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const LAST_SEEN_KEY = "released-last-seen";

type Owned = "all" | "missing" | "owned";
const OWNED_OPTIONS: { value: Owned; label: string }[] = [
  { value: "all", label: "All" },
  { value: "missing", label: "Missing" },
  { value: "owned", label: "In library" },
];

/**
 * The release calendar: what came out from the performers and studios this
 * profile follows, this month and the six before it. Months run down the
 * left, each day showing its stills; the month in view lists its scenes on
 * the right, and picking a day scrolls to it. Filters narrow both columns to
 * one source, or to what you have or don't. Unlike Wanted, scenes you have
 * stay on it, marked, because this is what happened rather than what to look
 * for.
 */
export function ReleasesPage({ tabs }: { tabs?: React.ReactNode } = {}) {
  const { data } = useQuery({ queryKey: qk.releaseCalendar, queryFn: fetchCalendar });

  const today = localDate(new Date());
  const thisMonth = today.slice(0, 7);
  const allScenes = data?.scenes ?? [];
  const lastSeen = useLastSeen(LAST_SEEN_KEY);
  const isNew = (scene: CalendarScene) =>
    lastSeen !== null && scene.foundAt !== null && Date.parse(scene.foundAt) > lastSeen;

  // The filters, applied to everything below the header.
  const [source, setSource] = useState<string | null>(null);
  const [owned, setOwned] = useState<Owned>("all");
  const sources = countBy(allScenes.flatMap((scene) => scene.sources));
  const scenes = allScenes.filter(
    (scene) =>
      (source === null || scene.sources.includes(source)) && (owned === "all" || scene.owned === (owned === "owned")),
  );
  const byDate = new Map(groupBy(scenes, (scene) => scene.date));

  // The six months before this one and this one, stacked in the left column.
  // Whichever is in view drives the list on the right.
  const earliest = addMonths(thisMonth, -6);
  const months = monthRange(earliest, thisMonth);
  const monthsKey = months.join();
  const [active, setActive] = useState(thisMonth);
  const [focusDay, setFocusDay] = useState<string | null>(null);
  const [focusScene, setFocusScene] = useState<string | null>(null);
  const monthRefs = useRef(new Map<string, HTMLElement>());
  const listRef = useRef<HTMLDivElement>(null);
  const activeRef = useRef(active);
  const ready = Boolean(data?.configured && data.following);

  // Make a month the one the list shows. Switching puts the list back at its
  // top and forgets the picked day and scene.
  const showMonth = useCallback((month: string) => {
    if (month === activeRef.current) return;
    activeRef.current = month;
    setActive(month);
    setFocusDay(null);
    setFocusScene(null);
    listRef.current?.scrollTo({ top: 0 });
  }, []);

  // The month "on screen" is the last one whose top has passed a line 40%
  // down the window, read on every scroll (once per frame).
  useEffect(() => {
    if (!ready) return;
    const order = monthsKey.split(",");
    let frame = 0;
    const update = () => {
      frame = 0;
      const line = window.innerHeight * 0.4;
      let current = order[0];
      for (const month of order) {
        const element = monthRefs.current.get(month);
        if (element && element.getBoundingClientRect().top <= line) current = month;
      }
      if (current) showMonth(current);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, [monthsKey, ready, showMonth]);

  // Open on this month, past ones above it.
  const jumped = useRef(false);
  useEffect(() => {
    if (!ready || jumped.current) return;
    jumped.current = true;
    monthRefs.current.get(thisMonth)?.scrollIntoView({ block: "start" });
  }, [ready, thisMonth]);

  const daysOf = (month: string) => [...byDate.entries()].filter(([date]) => date.startsWith(month)).sort();

  // A month on the rail: show it now and scroll the calendar to it.
  const jumpTo = (month: string) => {
    showMonth(month);
    monthRefs.current.get(month)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  // A day picked on the calendar: its month becomes the one shown, then, once
  // that has rendered, its releases scroll into view: in the right column on
  // wide screens, under its month otherwise.
  const pick = (date: string) => {
    showMonth(date.slice(0, 7));
    setFocusScene(null);
    setFocusDay(date);
  };
  useEffect(() => {
    if (!focusDay) return;
    if (isWide()) {
      const list = listRef.current;
      const target = list?.querySelector<HTMLElement>(`[data-day="${focusDay}"]`);
      if (list && target) list.scrollTo({ top: target.offsetTop - 8, behavior: "smooth" });
    } else {
      monthRefs.current
        .get(focusDay.slice(0, 7))
        ?.querySelector(`[data-day="${focusDay}"]`)
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [focusDay, active]);

  // A scene stepped to with the keyboard is brought into view where it is.
  useEffect(() => {
    if (!focusScene) return;
    const scope = isWide() ? listRef.current : monthRefs.current.get(activeRef.current);
    scope
      ?.querySelector(`[data-scene="${CSS.escape(focusScene)}"]`)
      ?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [focusScene]);

  const activeDays = daysOf(active);
  const activeScenes = activeDays.flatMap(([, list]) => list);
  const focused = activeScenes.find((scene) => scene.sceneId === focusScene) ?? null;

  // ↑/↓ a month, ←/→ a scene in the month shown, Enter opens it on StashDB.
  useEffect(() => {
    if (!ready) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      if (isTypingTarget(event.target)) return;
      const at = months.indexOf(activeRef.current);
      const index = activeScenes.findIndex((scene) => scene.sceneId === focusScene);
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        const next = months[at + (event.key === "ArrowDown" ? 1 : -1)];
        if (!next) return;
        event.preventDefault();
        jumpTo(next);
      } else if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
        if (activeScenes.length === 0) return;
        event.preventDefault();
        const step = event.key === "ArrowRight" ? 1 : -1;
        const next = index < 0 ? (step > 0 ? 0 : activeScenes.length - 1) : index + step;
        const scene = activeScenes[Math.max(0, Math.min(activeScenes.length - 1, next))];
        setFocusDay(null);
        setFocusScene(scene.sceneId);
      } else if (event.key === "Enter" && focused) {
        event.preventDefault();
        window.open(focused.url, "_blank", "noreferrer");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const newIn = (month: string) => scenes.filter((scene) => scene.date.startsWith(month) && isNew(scene)).length;
  const filtered = source !== null || owned !== "all";

  return (
    <AppShell title="Releases" ownHeading>
      <div className="relative isolate">
        <PageRibbon />
        <PageBody className="space-y-8 pb-24">
          {tabs && <div className="pt-[72px] md:pt-[80px]">{tabs}</div>}

          {data && !data.configured && (
            <p className="mx-auto max-w-xl text-center text-muted-foreground">
              Set <code className="text-foreground">STASHDB_API_KEY</code> on the server to see releases.
            </p>
          )}
          {data?.configured && !data.following && (
            <p className="mx-auto max-w-xl text-center text-muted-foreground">
              Follow performers or studios that are linked to StashDB, and their releases show here.
            </p>
          )}

          {ready && (
            <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-6 gap-y-3">
              <SourcePicker sources={sources} total={allScenes.length} source={source} onPick={setSource} />
              <div
                role="radiogroup"
                aria-label="What you have"
                className="flex shrink-0 rounded-full bg-foreground/[0.06] p-1"
              >
                {OWNED_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    role="radio"
                    aria-checked={owned === option.value}
                    onClick={() => setOwned(option.value)}
                    className={cn(
                      "rounded-full px-3.5 py-1 text-xs font-semibold transition-colors",
                      owned === option.value
                        ? "bg-foreground text-background"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {ready && (
            <div className="mx-auto grid max-w-7xl gap-12 lg:grid-cols-[3.5rem_minmax(0,42rem)_minmax(0,1fr)] lg:gap-x-10 xl:gap-x-14">
              {/* Every month down a slim rail; the one in view is lit. */}
              <div className="hidden lg:block">
                <div className="sticky top-[84px]">
                  <nav aria-label="Months">
                    <ol className="space-y-1 border-l border-white/10">
                      {months.map((month) => {
                        const fresh = newIn(month);
                        return (
                          <li key={month}>
                            <button
                              type="button"
                              aria-current={month === active ? "true" : undefined}
                              aria-label={fresh > 0 ? `${monthTitle(month)}, ${fresh} new` : monthTitle(month)}
                              onClick={() => jumpTo(month)}
                              className={cn(
                                "-ml-px flex items-center gap-1.5 border-l-2 py-1.5 pl-3 text-left text-xs font-semibold uppercase tracking-[0.2em] transition-colors",
                                month === active
                                  ? "border-primary text-primary"
                                  : "border-transparent text-muted-foreground hover:text-foreground",
                                month === thisMonth && month !== active && "text-foreground",
                              )}
                            >
                              {monthShort(month)}
                              {fresh > 0 && (
                                <span className="rounded-full bg-primary px-1 text-[9px] font-bold tracking-normal text-primary-foreground tabular-nums">
                                  {fresh}
                                </span>
                              )}
                            </button>
                          </li>
                        );
                      })}
                    </ol>
                  </nav>
                </div>
              </div>

              {/* The calendar: a month at a time down the page. */}
              <div className="space-y-24 lg:pb-[50vh]">
                {months.map((month) => {
                  const monthScenes = scenes.filter((scene) => scene.date.startsWith(month));
                  return (
                    <section
                      key={month}
                      data-month={month}
                      ref={(element) => {
                        if (element) monthRefs.current.set(month, element);
                        else monthRefs.current.delete(month);
                      }}
                      className={cn(
                        "scroll-mt-24 space-y-4 transition-opacity duration-500",
                        month !== active && "lg:opacity-35",
                      )}
                    >
                      <div className="space-y-3">
                        <h2
                          className={cn(
                            "text-5xl font-black uppercase leading-[0.9] tracking-tighter transition-colors duration-500 md:text-7xl",
                            // Outlined until it is the month in view, then filled.
                            month === active
                              ? "lg:text-primary"
                              : "lg:text-transparent lg:[-webkit-text-stroke:1.5px_color-mix(in_oklab,var(--color-foreground)_45%,transparent)]",
                          )}
                        >
                          {monthTitle(month)}
                        </h2>
                        <MonthSummary scenes={monthScenes} newCount={newIn(month)} filtered={filtered} />
                      </div>
                      <div className="grid grid-cols-7">
                        {WEEKDAYS.map((name) => (
                          <span
                            key={name}
                            className="pb-2 text-center text-[10px] font-semibold uppercase tracking-[0.15em] text-muted-foreground md:text-xs"
                          >
                            {name.slice(0, 2)}
                          </span>
                        ))}
                      </div>
                      {/* A printed calendar: hairlines between the days, the weekend faintly shaded. */}
                      <div className="!mt-0 grid grid-cols-7 border-l border-t border-white/[0.07]">
                        {monthCells(month).map((date, i) => {
                          if (!date)
                            return (
                              <span
                                key={`blank-${i}`}
                                className={cn(
                                  "aspect-square border-b border-r border-white/[0.07]",
                                  i % 7 >= 5 && "bg-white/[0.025]",
                                )}
                              />
                            );
                          const dayScenes = byDate.get(date) ?? [];
                          return (
                            <DayCell
                              key={date}
                              date={date}
                              scenes={dayScenes}
                              today={date === today}
                              past={date < today}
                              fresh={dayScenes.some(isNew)}
                              selected={date === focusDay || date === focused?.date}
                              onPick={() => pick(date)}
                            />
                          );
                        })}
                      </div>
                      {/* On narrow screens each month's releases sit under it. */}
                      <div className="pt-6 lg:hidden">
                        <MonthReleases
                          days={daysOf(month)}
                          today={today}
                          focusDay={focusDay}
                          focusScene={focusScene}
                          isNew={isNew}
                        />
                      </div>
                    </section>
                  );
                })}
              </div>

              {/* The releases of the month in view, pinned beside it. */}
              <aside className="hidden lg:block">
                <div
                  ref={listRef}
                  className="scrollbar-hide sticky top-[84px] max-h-[calc(100dvh-10rem)] space-y-8 overflow-y-auto overscroll-contain px-1 pb-8"
                >
                  <div key={active} className="animate-fade-up space-y-8">
                    <h2 className="text-2xl font-black uppercase tracking-tight md:text-3xl">{monthTitle(active)}</h2>
                    <MonthReleases
                      days={activeDays}
                      today={today}
                      focusDay={focusDay}
                      focusScene={focusScene}
                      isNew={isNew}
                    />
                  </div>
                </div>
              </aside>
            </div>
          )}
        </PageBody>
      </div>
    </AppShell>
  );
}

/**
 * "From: Everyone →": who the releases are from. It opens a sheet from the
 * right edge listing everyone with releases here, busiest first, each with
 * their photo (studios with a building) and count, with a search box.
 */
function SourcePicker({
  sources,
  total,
  source,
  onPick,
}: {
  sources: [string, number][];
  total: number;
  source: string | null;
  onPick: (source: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  // Faces from who this profile follows, matched by name.
  const { data: following } = useQuery({ queryKey: qk.following.list, queryFn: fetchFollowing, enabled: open });
  const faces = new Map((following?.performers ?? []).map((p) => [p.name, performerPortraitUrl(p)]));
  const studios = new Set((following?.studios ?? []).map((s) => s.name));

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  const needle = query.trim().toLowerCase();
  const rows: [string | null, number][] = [
    ...(needle ? [] : [[null, total] as [null, number]]),
    ...sources.filter(([name]) => name.toLowerCase().includes(needle)),
  ];
  const choose = (name: string | null) => {
    onPick(name);
    setOpen(false);
    setQuery("");
  };

  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
        className="group/from flex min-w-0 items-center gap-2 text-sm"
      >
        <span className="text-muted-foreground">From:</span>
        <span
          className={cn(
            "truncate font-semibold transition-colors group-hover/from:text-primary",
            source !== null ? "sensitive text-primary" : "text-foreground",
          )}
        >
          {source ?? "Everyone"}
        </span>
        <ArrowRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover/from:translate-x-0.5 group-hover/from:text-primary" />
      </button>

      {open && (
        <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label="Who it's from">
          <button
            type="button"
            aria-label="Close"
            onClick={() => setOpen(false)}
            className="absolute inset-0 cursor-default bg-black/50 animate-fade-in"
          />
          <div className="absolute inset-y-0 right-0 flex w-[22rem] max-w-full animate-slide-in-right flex-col border-l border-white/10 bg-background/95 shadow-2xl backdrop-blur-xl">
            <div className="flex items-center justify-between px-5 pb-3 pt-5">
              <h2 className="text-xs font-semibold uppercase tracking-[0.3em] text-primary">From</h2>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close"
                className="flex size-8 items-center justify-center rounded-full text-muted-foreground hover:bg-foreground/[0.07] hover:text-foreground"
              >
                <X className="size-4" />
              </button>
            </div>
            <div className="px-5 pb-3">
              <div className="flex items-center gap-2 rounded-full bg-foreground/[0.06] px-3.5">
                <Search className="size-4 shrink-0 text-muted-foreground" />
                <input
                  autoFocus
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search who you follow…"
                  aria-label="Search who you follow"
                  className="w-full bg-transparent py-2 text-sm outline-none placeholder:text-muted-foreground"
                />
              </div>
            </div>
            <ul className="scrollbar-hide flex-1 overflow-y-auto px-2 pb-6">
              {rows.map(([name, count]) => {
                const on = source === name;
                return (
                  <li key={name ?? ""}>
                    <button
                      type="button"
                      aria-pressed={on}
                      onClick={() => choose(name)}
                      className={cn(
                        "flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left transition-colors hover:bg-foreground/[0.06]",
                        on && "bg-primary/10",
                      )}
                    >
                      {name === null ? (
                        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-foreground/[0.08] text-muted-foreground">
                          <Users className="size-4" />
                        </span>
                      ) : studios.has(name) && !faces.has(name) ? (
                        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-foreground/[0.08] text-muted-foreground">
                          <Building2 className="size-4" />
                        </span>
                      ) : (
                        <PerformerAvatar
                          name={name}
                          src={faces.get(name)}
                          className={cn("sensitive size-10 shrink-0", on && "ring-2 ring-primary")}
                        />
                      )}
                      <span
                        className={cn(
                          "min-w-0 flex-1 truncate text-sm",
                          on ? "font-semibold text-primary" : "text-foreground",
                          name !== null && "sensitive",
                        )}
                      >
                        {name ?? "Everyone"}
                      </span>
                      <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{count}</span>
                    </button>
                  </li>
                );
              })}
              {rows.length === 0 && <li className="px-3 py-3 text-sm text-muted-foreground">No one by that name.</li>}
            </ul>
          </div>
        </div>
      )}
    </>
  );
}

/** "14 releases · 9 missing · 3 new · most from Studio A", under a month's name. */
function MonthSummary({
  scenes,
  newCount,
  filtered,
}: {
  scenes: CalendarScene[];
  newCount: number;
  filtered: boolean;
}) {
  if (scenes.length === 0) {
    return <p className="text-sm text-muted-foreground">{filtered ? "Nothing matching this month" : "Nothing out"}</p>;
  }
  const missing = scenes.filter((scene) => !scene.owned).length;
  const [top] = countBy(scenes.flatMap((scene) => scene.sources));
  return (
    <p className="text-sm text-muted-foreground">
      <span className="font-semibold text-foreground tabular-nums">{scenes.length}</span>{" "}
      {scenes.length === 1 ? "release" : "releases"}
      {missing > 0 && (
        <>
          {" · "}
          <span className="tabular-nums">{missing}</span> missing
        </>
      )}
      {newCount > 0 && (
        <>
          {" · "}
          <span className="font-semibold text-primary tabular-nums">{newCount} new</span>
        </>
      )}
      {top && top[1] > 1 && (
        <>
          {" · most from "}
          <span className="sensitive text-foreground">{top[0]}</span>
        </>
      )}
    </p>
  );
}

/** A month's releases, day by day. */
function MonthReleases({
  days,
  today,
  focusDay,
  focusScene,
  isNew,
}: {
  days: [string, CalendarScene[]][];
  today: string;
  focusDay: string | null;
  focusScene: string | null;
  isNew: (scene: CalendarScene) => boolean;
}) {
  if (days.length === 0) {
    return <p className="text-muted-foreground">Nothing here this month.</p>;
  }
  return (
    <div className="space-y-6">
      {days.map(([date, list]) => {
        const day = new Date(`${date}T12:00:00`);
        const lit = focusDay === date || date === today;
        return (
          <div key={date} data-day={date} className="scroll-mt-24">
            {/* The day as a thin divider that stays pinned while its rows scroll under it. */}
            <h3 className="sticky top-[60px] z-10 flex items-center gap-3 bg-background/90 py-2 backdrop-blur-md lg:top-0">
              <span
                className={cn(
                  "shrink-0 text-xs font-bold uppercase tracking-[0.25em]",
                  lit ? "text-primary" : "text-foreground",
                )}
              >
                {date === today ? "Today" : day.toLocaleDateString(undefined, { weekday: "short" })}{" "}
                <span className="tabular-nums">{day.getDate()}</span>
              </span>
              <span className={cn("h-px flex-1", lit ? "bg-primary/40" : "bg-white/10")} />
              <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">{list.length}</span>
            </h3>
            <ul className="space-y-1 pt-1">
              {list.map((scene) => (
                <SceneRow
                  key={scene.sceneId}
                  scene={scene}
                  fresh={isNew(scene)}
                  focused={scene.sceneId === focusScene}
                />
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

/**
 * One day of the month. A day with releases shows its first still, with a
 * count when there are more, and picks the day; one with no still is tinted
 * by how many came out. An empty day is just its number.
 */
function DayCell({
  date,
  scenes,
  today,
  past,
  fresh,
  selected,
  onPick,
}: {
  date: string;
  scenes: CalendarScene[];
  today: boolean;
  past: boolean;
  fresh: boolean;
  selected: boolean;
  onPick: () => void;
}) {
  const day = Number(date.slice(8));
  const weekday = new Date(`${date}T12:00:00`).getDay();
  const weekend = weekday === 0 || weekday === 6;
  const cover = scenes.find((scene) => scene.image && !scene.owned) ?? scenes.find((scene) => scene.image);
  const allOwned = scenes.length > 0 && scenes.every((scene) => scene.owned);
  const number = (
    <span
      className={cn(
        "absolute left-1.5 top-1 z-10 text-xs font-black tabular-nums md:left-2.5 md:top-1.5 md:text-base",
        scenes.length > 0 && "[text-shadow:0_1px_4px_rgb(0_0_0/0.8)]",
        today && "text-primary [text-shadow:0_0_12px_var(--color-primary)]",
      )}
    >
      {day}
    </span>
  );
  // Today glows, and a thin bar marks it along the bottom of its cell.
  const todayMark = today && (
    <span
      aria-hidden
      className="absolute inset-x-0 bottom-0 z-10 h-0.5 bg-primary shadow-[0_0_10px_var(--color-primary)]"
    />
  );

  if (scenes.length === 0) {
    return (
      <span
        className={cn(
          "relative aspect-square border-b border-r border-white/[0.07]",
          weekend && "bg-white/[0.025]",
          past ? "text-foreground/20" : "text-foreground/45",
        )}
      >
        {number}
        {todayMark}
      </span>
    );
  }

  const label = new Date(`${date}T12:00:00`).toLocaleDateString(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
  });
  // With no still to show, the busier the day the deeper the tint.
  const heat = Math.min(15 + scenes.length * 10, 55);
  return (
    <button
      type="button"
      onClick={onPick}
      aria-pressed={selected}
      aria-label={`${label}: ${scenes.length} ${scenes.length === 1 ? "release" : "releases"}${fresh ? ", new since you last looked" : ""}`}
      className={cn(
        "group/day relative aspect-square overflow-hidden border-b border-r border-white/[0.07] text-white",
        cover?.image && "bg-secondary",
        (selected || today) && "z-10",
      )}
      style={
        cover?.image
          ? undefined
          : { backgroundColor: `color-mix(in oklab, var(--color-primary) ${heat}%, transparent)` }
      }
    >
      {cover?.image && (
        <>
          <img
            src={cover.image}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            className={cn(
              "sensitive absolute inset-0 size-full object-cover transition-transform duration-700 ease-out group-hover/day:scale-110",
              (past || allOwned) && "opacity-50",
              allOwned && "grayscale",
            )}
          />
          <span className="absolute inset-0 bg-gradient-to-b from-black/60 via-transparent to-black/50" />
          {/* A soft vignette, so neighbouring stills don't run into each other. */}
          <span className="absolute inset-0 shadow-[inset_0_0_18px_rgb(0_0_0/0.65)]" />
        </>
      )}
      {/* The ring sits over the still, which would otherwise hide it. */}
      <span
        aria-hidden
        className={cn(
          "pointer-events-none absolute inset-0 z-10 transition-shadow",
          selected
            ? "ring-2 ring-inset ring-primary"
            : today
              ? "ring-1 ring-inset ring-primary/70"
              : "group-hover/day:ring-1 group-hover/day:ring-inset group-hover/day:ring-white/60",
        )}
      />
      {number}
      {todayMark}
      {fresh && (
        <span
          aria-hidden
          className="absolute right-1.5 top-1.5 z-10 size-2 rounded-full bg-primary shadow-[0_0_8px_var(--color-primary)] md:right-2 md:top-2"
        />
      )}
      {scenes.length > 1 && (
        <span className="absolute bottom-1 right-1 z-10 rounded-full bg-primary px-1.5 text-[10px] font-bold tabular-nums text-primary-foreground md:bottom-1.5 md:right-1.5 md:px-2 md:text-xs">
          {scenes.length}
        </span>
      )}
    </button>
  );
}

/** One release as a row: a small still, then what it is. */
function SceneRow({ scene, fresh, focused }: { scene: CalendarScene; fresh: boolean; focused: boolean }) {
  const detail = [scene.studio, scene.performers.join(", ")].filter(Boolean).join(" · ");
  return (
    <li data-scene={scene.sceneId} className="scroll-my-14">
      <a
        href={scene.url}
        target="_blank"
        rel="noreferrer"
        className={cn(
          "group/row flex items-center gap-4 rounded-xl p-2 transition-colors hover:bg-foreground/[0.05]",
          focused && "bg-primary/10 ring-1 ring-inset ring-primary/50",
        )}
      >
        <span className="relative aspect-video w-32 shrink-0 overflow-hidden rounded-lg bg-secondary md:w-36">
          {scene.image && (
            <img
              src={scene.image}
              alt=""
              loading="lazy"
              referrerPolicy="no-referrer"
              className={cn(
                "sensitive absolute inset-0 size-full object-cover transition-transform duration-500 group-hover/row:scale-105",
                scene.owned && "opacity-40 grayscale",
              )}
            />
          )}
        </span>
        <span className="min-w-0 flex-1 space-y-1">
          <span
            className={cn(
              "sensitive line-clamp-2 block text-sm font-semibold leading-snug transition-colors group-hover/row:text-primary",
              focused && "text-primary",
            )}
          >
            {scene.title ?? "Untitled"}
          </span>
          {detail && <span className="sensitive block truncate text-xs text-muted-foreground">{detail}</span>}
          {(fresh || scene.owned) && (
            <span className="flex gap-1.5 pt-0.5">
              {fresh && (
                <span className="rounded-full bg-primary px-2 py-px text-[9px] font-bold uppercase tracking-wider text-primary-foreground">
                  New
                </span>
              )}
              {scene.owned && (
                <span className="rounded-full bg-foreground/[0.08] px-2 py-px text-[9px] font-semibold uppercase tracking-wider text-muted-foreground">
                  In library
                </span>
              )}
            </span>
          )}
        </span>
      </a>
    </li>
  );
}

function isWide(): boolean {
  return window.matchMedia("(min-width: 1024px)").matches;
}

/** Each value with how often it appears, most often first, then by name. */
function countBy(values: string[]): [string, number][] {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

/** The month's days as YYYY-MM-DD, padded with nulls to start on a Monday. */
function monthCells(month: string): (string | null)[] {
  const [year, m] = month.split("-").map(Number);
  const first = new Date(year, m - 1, 1);
  const lead = (first.getDay() + 6) % 7;
  const count = new Date(year, m, 0).getDate();
  return [
    ...Array.from({ length: lead }, () => null),
    ...Array.from({ length: count }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`),
  ];
}

function groupBy<T>(list: T[], key: (item: T) => string): [string, T[]][] {
  const groups = new Map<string, T[]>();
  for (const item of list) {
    const k = key(item);
    groups.set(k, [...(groups.get(k) ?? []), item]);
  }
  return [...groups.entries()];
}

function monthTitle(month: string): string {
  const date = new Date(`${month}-01T12:00:00`);
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString(undefined, { month: "long", year: sameYear ? undefined : "numeric" });
}

/** YYYY-MM moved on (or back) by a number of months. */
function addMonths(month: string, step: number): string {
  const [year, m] = month.split("-").map(Number);
  const date = new Date(year, m - 1 + step, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

/** A month for the rail: "Dec", or "Dec 27" outside this year. */
function monthShort(month: string): string {
  const date = new Date(`${month}-01T12:00:00`);
  const name = date.toLocaleDateString(undefined, { month: "short" });
  return date.getFullYear() === new Date().getFullYear() ? name : `${name} ${String(date.getFullYear()).slice(2)}`;
}

/** Every YYYY-MM from the first to the last, inclusive. */
function monthRange(first: string, last: string): string[] {
  const months = [first];
  while (months.at(-1)! < last) months.push(addMonths(months.at(-1)!, 1));
  return months;
}

/** YYYY-MM-DD in the viewer's own time zone, to compare with release dates. */
function localDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
