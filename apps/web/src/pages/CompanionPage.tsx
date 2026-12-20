// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Eye, EyeOff, Ghost, Lock, Search, ShieldAlert } from "lucide-react";
import { BrandMark } from "@/components/BrandLogo";
import { fetchSuggestions, type ItemHit, type PerformerHit } from "@/components/searchRows";
import { CLOSED, desktop, type NowPlaying, type ShellState } from "@/lib/desktopBridge";
import { useDisguise } from "@/lib/disguise";
import { circleStyle, performerPortraitUrl } from "@/lib/performerApi";
import { qk } from "@/lib/queryKeys";
import { cn } from "@/lib/utils";
import { MuseCard, PinnedList, StatusStrip } from "./companion/Glance";
import { NowPlayingCard } from "./companion/NowPlayingCard";
import { RowMenu, VideoRow, type PanelVideo, type RowMenuTarget } from "./companion/VideoRow";
import { Empty, ROW, Section, getJson, onRowKeys, openInMain, rowClass, send, showMain } from "./companion/shared";

/**
 * The menu bar companion: the panel the Mac app drops down from its menu bar
 * icon (desktop/src/main.ts). Now playing with its controls, search, the
 * muse, pinned performers, what to resume, new drops and a glance at your
 * rank and the library, with discreet, private viewing and panic one
 * click away. The arrow keys walk it; right-click a video for more.
 *
 * Rendered on its own at /companion, outside the router and the app's frame
 * (main.tsx): no top bar, no player, no profile picker. It shares the main
 * window's session, so its requests are signed in as that window is.
 *
 * It trusts the main window, not itself, for whether anything may show. The
 * main window reports open only while its library is on screen
 * (lib/desktopShell.ts). Until then, and whenever it is locked, signed out
 * or showing the decoy, this shows only a way to open the app, and keeps
 * nothing it fetched.
 */
export function CompanionPage() {
  const bridge = desktop();
  const [state, setState] = useState<ShellState>(CLOSED);
  const [playing, setPlaying] = useState<NowPlaying | null>(null);
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!bridge?.shellState) return;
    let live = true;
    void bridge.shellState().then((next) => {
      if (live) setState(next);
    });
    void bridge.nowPlaying?.().then((next) => {
      if (live) setPlaying(next);
    });
    const offState = bridge.onShellState?.((next) => setState(next));
    const offPlaying = bridge.onNowPlaying?.((next) => setPlaying(next));
    return () => {
      live = false;
      offState?.();
      offPlaying?.();
    };
  }, [bridge]);

  // Closed means forgotten: what was fetched while open doesn't wait in
  // memory for the next look.
  useEffect(() => {
    if (!state.open) {
      queryClient.removeQueries();
      setPlaying(null);
    }
  }, [state.open, queryClient]);

  // The main window's discreet mode, on this page's root, so the app's own
  // rules (index.css) blur pictures and, if asked, names here too.
  useEffect(() => {
    const root = document.documentElement;
    if (state.discreet) root.setAttribute("data-discreet", "true");
    else root.removeAttribute("data-discreet");
    if (state.discreet && state.discreetText) root.setAttribute("data-discreet-text", "true");
    else root.removeAttribute("data-discreet-text");
    root.style.setProperty("--discreet-blur", state.discreetBlur);
  }, [state.discreet, state.discreetText, state.discreetBlur]);

  if (!bridge?.shellState) {
    return (
      <Frame>
        <p className="m-auto max-w-[16rem] text-center text-sm text-muted-foreground">
          This panel lives in the Mac app's menu bar.
        </p>
      </Frame>
    );
  }

  return state.open ? <OpenPanel state={state} playing={playing} /> : <ClosedPanel />;
}

function Frame({ children, onKeyDown }: { children: React.ReactNode; onKeyDown?: React.KeyboardEventHandler<HTMLDivElement> }) {
  return (
    <div onKeyDown={onKeyDown} className="flex h-dvh select-none flex-col overflow-hidden bg-background text-foreground">
      {children}
    </div>
  );
}

/** Locked, signed out, the decoy, or not loaded yet: nothing but the way in. */
function ClosedPanel() {
  const disguise = useDisguise();
  const disguised = disguise.id !== "none";
  return (
    <Frame>
      <div className="m-auto flex flex-col items-center gap-5 px-8 text-center">
        {disguised ? (
          <img src={disguise.icon} alt="" className="size-12" />
        ) : (
          <Lock className="size-7 text-muted-foreground" />
        )}
        <p className="text-sm text-muted-foreground">Open {disguise.name} to unlock.</p>
        <button
          type="button"
          onClick={showMain}
          className="rounded-full bg-foreground px-5 py-2 text-sm font-semibold text-background transition-opacity hover:opacity-90"
        >
          Open {disguise.name}
        </button>
      </div>
    </Frame>
  );
}

type DropItem = PanelVideo & { createdAt: string };

function OpenPanel({ state, playing }: { state: ShellState; playing: NowPlaying | null }) {
  const disguise = useDisguise();
  const [query, setQuery] = useState("");
  const [menu, setMenu] = useState<RowMenuTarget | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const input = useRef<HTMLInputElement>(null);
  const searching = query.trim().length >= 2;

  // Each time the panel drops down it gets focus: start from the search box.
  // The search shortcut says so outright.
  useEffect(() => {
    const focusSearch = () => {
      input.current?.focus();
      input.current?.select();
    };
    focusSearch();
    window.addEventListener("focus", focusSearch);
    const off = desktop()?.onFocusSearch?.(focusSearch);
    return () => {
      window.removeEventListener("focus", focusSearch);
      off?.();
    };
  }, []);

  const resume = useQuery({
    queryKey: qk.companion.resume,
    queryFn: () => getJson<{ items: PanelVideo[] }>("/api/continue-watching"),
  });
  const summary = useQuery({
    queryKey: qk.companion.dropsSummary,
    queryFn: () => getJson<{ newCount: number; days: number }>("/api/following/summary"),
  });
  const drops = useQuery({
    queryKey: qk.companion.drops,
    queryFn: () => getJson<{ items: DropItem[] }>("/api/following/feed?page=1&order=added&unwatched=true"),
  });
  const results = useQuery({
    queryKey: qk.companion.search(query.trim()),
    queryFn: () => fetchSuggestions(query.trim()),
    enabled: searching,
    placeholderData: (previous) => previous,
  });

  const resumeItems = (resume.data?.items ?? []).slice(0, 3);
  // The feed has no window of its own; "new" is what the bell counts. And
  // anything already started belongs under Resume, not here as well.
  const days = summary.data?.days ?? 7;
  const now = useNow();
  const since = now - days * 24 * 60 * 60 * 1000;
  const resumeIds = new Set((resume.data?.items ?? []).map((item) => item.id));
  const freshDrops = (drops.data?.items ?? []).filter(
    (item) => Date.parse(item.createdAt) >= since && !item.lastPositionSeconds && !resumeIds.has(item.id),
  );
  const newDrops = freshDrops.slice(0, 4);

  return (
    <Frame onKeyDown={onRowKeys}>
      <label className="flex shrink-0 items-center gap-3 border-b border-foreground/10 px-5 py-4">
        <Search className="size-4 shrink-0 text-muted-foreground" />
        <input
          {...ROW}
          ref={input}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && query.trim()) openInMain(`/browse?q=${encodeURIComponent(query.trim())}`);
          }}
          placeholder="Search"
          aria-label="Search"
          spellCheck={false}
          className="min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-muted-foreground/70"
        />
      </label>

      {playing && !searching && <NowPlayingCard playing={playing} />}

      <div className="min-h-0 flex-1 overflow-y-auto pb-2">
        {searching ? (
          <SearchResults
            performers={results.data?.performers ?? []}
            studios={results.data?.studios ?? []}
            items={results.data?.items ?? []}
            loading={results.isPending}
            query={query.trim()}
            discreet={state.discreet}
            onMenu={setMenu}
          />
        ) : (
          <>
            <MuseCard />
            <PinnedList pins={state.pins} />
            <Section title="Resume">
              {resumeItems.length === 0 && !resume.isPending && <Empty>Nothing half-finished.</Empty>}
              {resumeItems.map((item) => (
                <VideoRow
                  key={item.id}
                  video={item}
                  detail={timeLeft(item)}
                  progress={progress(item)}
                  action="resume"
                  discreet={state.discreet}
                  onMenu={setMenu}
                />
              ))}
            </Section>
            <Section
              title="New drops"
              count={summary.data?.newCount}
              onMore={summary.data?.newCount ? () => openInMain("/feed") : undefined}
            >
              {newDrops.length === 0 && !drops.isPending && <Empty>Nothing new from who you follow.</Empty>}
              {newDrops.map((item) => (
                <VideoRow
                  key={item.id}
                  video={item}
                  detail={arrived(item.createdAt)}
                  action="play"
                  discreet={state.discreet}
                  onMenu={setMenu}
                />
              ))}
            </Section>
            <StatusStrip isOwner={state.isOwner} discreet={state.discreet} />
          </>
        )}
      </div>

      <footer className="flex shrink-0 items-center justify-between gap-2 border-t border-foreground/10 px-4 py-3">
        <button
          {...ROW}
          type="button"
          onClick={showMain}
          className="flex min-w-0 items-center gap-2 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:text-foreground focus-visible:outline-none"
        >
          {disguise.id === "none" ? (
            // The mark sets its own (large) type size; this one is a footer's.
            <BrandMark className="text-[17px]" />
          ) : (
            <img src={disguise.icon} alt="" className="size-4" />
          )}
          <span className="truncate">Open {disguise.name}</span>
        </button>
        <div className="flex shrink-0 items-center gap-1">
          <Toggle
            on={state.discreet}
            label={state.discreet ? "Discreet mode is on: turn it off" : "Turn on discreet mode"}
            onClick={() => send({ type: "discreet" })}
          >
            {state.discreet ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
          </Toggle>
          <Toggle
            on={state.privateViewing}
            label={state.privateViewing ? "Private viewing is on: turn it off" : "Turn on private viewing"}
            onClick={() => send({ type: "private-viewing" })}
          >
            <Ghost className="size-4" />
          </Toggle>
          <button
            {...ROW}
            type="button"
            onClick={() => desktop()?.panic?.()}
            className="ml-1 flex items-center gap-1.5 rounded-full bg-red-600/90 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-red-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-300"
          >
            <ShieldAlert className="size-3.5" />
            Panic
          </button>
        </div>
      </footer>

      {/* Keyed so each right-click is a fresh menu, not the last one's "done". */}
      {menu && <RowMenu key={`${menu.video.id}:${menu.x}:${menu.y}`} target={menu} onClose={closeMenu} />}
    </Frame>
  );
}

/** The time, ticking each minute: enough for "Arrived today". */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);
  return now;
}

function Toggle({
  on,
  label,
  onClick,
  children,
}: {
  on: boolean;
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      {...ROW}
      type="button"
      aria-label={label}
      aria-pressed={on}
      title={label}
      onClick={onClick}
      className={cn(
        "flex size-8 items-center justify-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/40",
        on ? "bg-[#ff2d95]/20 text-[#ff5fae]" : "text-muted-foreground hover:bg-foreground/10 hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

function SearchResults({
  performers,
  studios,
  items,
  loading,
  query,
  discreet,
  onMenu,
}: {
  performers: PerformerHit[];
  studios: { id: number; name: string }[];
  items: ItemHit[];
  loading: boolean;
  query: string;
  discreet: boolean;
  onMenu: (target: RowMenuTarget) => void;
}) {
  const nothing = !loading && performers.length + studios.length + items.length === 0;
  return (
    <>
      {performers.length > 0 && (
        <Section title="Performers">
          {performers.map((performer) => {
            const portrait = performerPortraitUrl(performer);
            return (
              <button
                {...ROW}
                key={performer.id}
                type="button"
                onClick={() => openInMain(`/performer/${performer.id}`)}
                className={rowClass}
              >
                <span className="size-9 shrink-0 overflow-hidden rounded-full bg-secondary">
                  {portrait && (
                    <img src={portrait} alt="" style={circleStyle(performer)} className="h-full w-full object-cover" />
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="sensitive block truncate text-[13px] font-medium">{performer.name}</span>
                  <span className="block text-[11px] text-muted-foreground">
                    {performer.videoCount} {performer.videoCount === 1 ? "video" : "videos"}
                  </span>
                </span>
              </button>
            );
          })}
        </Section>
      )}
      {studios.length > 0 && (
        <Section title="Studios">
          {studios.map((studio) => (
            <button
              {...ROW}
              key={studio.id}
              type="button"
              onClick={() => openInMain(`/studio/${studio.id}`)}
              className={rowClass}
            >
              <span className="sensitive truncate text-[13px] font-medium">{studio.name}</span>
            </button>
          ))}
        </Section>
      )}
      {items.length > 0 && (
        <Section title="Videos">
          {items.map((item) => (
            <VideoRow
              key={item.id}
              video={{ ...item, durationSeconds: null }}
              detail={item.performers.map((p) => p.name).join(", ") || (item.releaseDate?.slice(0, 4) ?? "")}
              action="open"
              discreet={discreet}
              onMenu={onMenu}
            />
          ))}
        </Section>
      )}
      {nothing && <Empty>Nothing called “{query}”.</Empty>}
      <button
        {...ROW}
        type="button"
        onClick={() => openInMain(`/browse?q=${encodeURIComponent(query)}`)}
        className={cn(rowClass, "mt-2 text-[13px] text-muted-foreground")}
      >
        <Search className="size-3.5" />
        Search the library for “{query}”
      </button>
    </>
  );
}

function progress(item: PanelVideo): number | undefined {
  if (!item.durationSeconds || !item.lastPositionSeconds) return undefined;
  return Math.min(100, Math.max(0, (item.lastPositionSeconds / item.durationSeconds) * 100));
}

/** "12 min left", or how far in when the length isn't known. */
export function timeLeft(item: PanelVideo): string {
  const position = item.lastPositionSeconds ?? 0;
  if (!item.durationSeconds) return `${Math.max(1, Math.round(position / 60))} min in`;
  const left = Math.max(0, item.durationSeconds - position);
  if (left < 60) return "Under a minute left";
  const minutes = Math.round(left / 60);
  if (minutes < 60) return `${minutes} min left`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min left`;
}

/** "Arrived today", "Arrived 3 days ago". */
export function arrived(createdAt: string, now = Date.now()): string {
  const days = Math.floor((now - Date.parse(createdAt)) / (24 * 60 * 60 * 1000));
  if (days <= 0) return "Arrived today";
  if (days === 1) return "Arrived yesterday";
  return `Arrived ${days} days ago`;
}
