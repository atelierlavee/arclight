// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { ChevronDown, ChevronUp, LayoutList, Moon, Play, Undo2, Volume2, VolumeX, X } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { Portal } from "@/components/Portal";
import { ChannelsViewSwitch } from "@/components/channels/ChannelsViewSwitch";
import { MomentsFeed } from "@/components/channels/MomentsFeed";
import { PeepWall } from "@/components/channels/PeepWall";
import { PlayerMedia } from "@/components/mediaDetail/PlayerMedia";
import { isTypingTarget } from "@/components/mediaDetail/playerUtils";
import { PreviewClip } from "@/components/PreviewClip";
import { useAppearance } from "@/lib/appearance";
import {
  AD_HOC_KEY,
  airTime,
  GUIDE_SPAN_MS,
  guideBlock,
  guideStart,
  nextSleep,
  readLastChannel,
  remainingLabel,
  stepChannel,
  useChannels,
  useLineup,
  writeLastChannel,
  type Channel,
} from "@/lib/channelsApi";
import { fetchItem, thumbnailUrl } from "@/lib/mediaItemApi";
import { qk } from "@/lib/queryKeys";
import { cn } from "@/lib/utils";

const routeApi = getRouteApi("/channels");

/** How long the on-screen display stays after the last touch. */
const OSD_MS = 4000;
/** How long typed digits wait for the next one before tuning. */
const DIGIT_MS = 1200;
/** The burst of static between channels. */
const STATIC_MS = 420;
/** A vertical swipe at least this long, and no slower than this, changes channel. */
const SWIPE_PX = 70;
const SWIPE_MS = 600;

const KIND_LABELS: Record<Channel["kind"], string> = {
  mix: "Your mix",
  category: "Category",
  performer: "Performer",
  studio: "Studio",
  tag: "Tag",
};

/**
 * Where the set has moved on to since tuning in: how many videos have ended
 * since, against which lineup (its key and when it was fetched). A different
 * lineup makes it stale, which is the same as zero — joined live again.
 */
type Played = { key: string; fetchedAt: number; ended: number };

/**
 * Channels: the library as live television (see api/channels.ts).
 *
 * Tuning in joins each channel where its clock has got to, part-way through
 * whatever is on; when that ends the next one starts, and so on for as long
 * as the set is on. Up and down (or a swipe) change channel, digits go
 * straight to one, Backspace flips back to the last one, G opens the guide,
 * S sets the sleep timer and Enter leaves for the full player.
 *
 * Any performer, studio or tag can be watched as a channel from its page,
 * followed or not; those sit off the dial, and up or down from one goes back
 * onto it.
 *
 * Nothing is recorded while watching here — no resume point, no history —
 * which is what makes channel-hopping free. Enter is how to watch properly.
 *
 * The page's other views are the peep wall (`view=wall`): the same lean-back
 * job, a dozen silent previews instead of one channel with sound; and
 * moments (`view=moments`): short stretches swiped through one at a time.
 */
export function ChannelsPage() {
  const { view } = routeApi.useSearch();
  // The set is unmounted, not paused, while the wall is up: nothing plays
  // underneath, and coming back tunes in live again, as switching a TV
  // back on would.
  // Portalled: each view fills the screen, but <main>'s fade-in makes a
  // stacking context that kept them under the app's header, which then sat
  // over the top row and took its clicks (see Portal.tsx).
  return (
    <AppShell>
      <Portal>{view === "wall" ? <PeepWall /> : view === "moments" ? <MomentsFeed /> : <ChannelSet />}</Portal>
    </AppShell>
  );
}

/** The set itself: one channel playing, with the OSD, guide and sleep timer. */
function ChannelSet() {
  const { c } = routeApi.useSearch();
  const navigate = useNavigate();
  const { motion, hoverPreview, discreet } = useAppearance();
  const dial = useChannels();
  const channels = useMemo(() => dial.data?.channels ?? [], [dial.data]);
  // Read once: where to start when the link names no channel.
  const [remembered] = useState(readLastChannel);
  const onDial = (candidate: string | null | undefined) =>
    Boolean(candidate) && channels.some((channel) => channel.key === candidate);
  const key =
    c && (onDial(c) || AD_HOC_KEY.test(c))
      ? c
      : onDial(remembered)
        ? remembered
        : (channels[0]?.key ?? null);
  const dialEntry = channels.find((candidate) => candidate.key === key) ?? null;
  const lineup = useLineup(key);

  const videoRef = useRef<HTMLVideoElement>(null);
  const [played, setPlayed] = useState<Played | null>(null);
  // Both tagged with the video they belong to, so a new video starts
  // unseeked at zero without an effect to reset them.
  const [seekedId, setSeekedId] = useState<number | null>(null);
  const [clock, setClock] = useState<{ id: number; seconds: number } | null>(null);
  const [muted, setMuted] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [osd, setOsd] = useState(true);
  const [guideOpen, setGuideOpen] = useState(false);
  const [digits, setDigits] = useState("");
  const [staticOn, setStaticOn] = useState(false);
  const [sleepAt, setSleepAt] = useState<number | null>(null);
  const [asleep, setAsleep] = useState<Date | null>(null);
  const [tick, setTick] = useState(() => Date.now());
  const osdTimer = useRef<number | undefined>(undefined);
  // The channel before this one, for Backspace: TV remotes' Last button.
  const [previousKey, setPreviousKey] = useState<string | null>(null);
  const touch = useRef<{ x: number; y: number; at: number } | null>(null);

  const reveal = useCallback(() => {
    setOsd(true);
    window.clearTimeout(osdTimer.current);
    osdTimer.current = window.setTimeout(() => setOsd(false), OSD_MS);
  }, []);
  // Shown on arrival, then gone after the usual pause.
  useEffect(() => {
    osdTimer.current = window.setTimeout(() => setOsd(false), OSD_MS);
    return () => window.clearTimeout(osdTimer.current);
  }, []);

  // A fresh lineup is a fresh tune: join wherever the clock says, then move
  // one along each time a video ends.
  const data = lineup.data && lineup.data.key === key ? lineup.data : undefined;
  const items = data?.items ?? [];
  const ended =
    played && data && played.key === data.key && played.fetchedAt === lineup.dataUpdatedAt ? played.ended : 0;
  const index = data && items.length > 0 ? (data.index + ended) % items.length : -1;
  const live = ended === 0;
  const current = index >= 0 ? items[index] : undefined;
  const next = index >= 0 ? items[(index + 1) % items.length] : undefined;
  const seeked = current !== undefined && seekedId === current.id;
  const time = current && clock?.id === current.id ? clock.seconds : 0;
  const label = dialEntry?.label ?? data?.label ?? "";
  const kind = dialEntry?.kind ?? data?.kind ?? "mix";
  const detail = useQuery({
    queryKey: qk.mediaItem.detail(current?.id ?? 0),
    queryFn: () => fetchItem(current!.id),
    enabled: current !== undefined,
  });

  // Back here next time — the dial's channels only: a performer opened once
  // from their page shouldn't become where Channels always starts.
  useEffect(() => {
    if (data?.onDial) writeLastChannel(data.key);
  }, [data]);

  const advance = useCallback(() => {
    if (!data) return;
    // A one-video channel loops that video: the id doesn't change, so
    // nothing would reload it.
    if (items.length === 1 && videoRef.current) {
      videoRef.current.currentTime = 0;
      void videoRef.current.play().catch(() => {});
    }
    const fetchedAt = lineup.dataUpdatedAt;
    setPlayed((was) => ({
      key: data.key,
      fetchedAt,
      ended: (was && was.key === data.key && was.fetchedAt === fetchedAt ? was.ended : 0) + 1,
    }));
  }, [data, items.length, lineup.dataUpdatedAt]);

  // A video that can't be opened (gone since the lineup was drawn) is skipped,
  // the way a station cuts to the next programme rather than to black.
  useEffect(() => {
    if (!detail.isError) return;
    const timer = window.setTimeout(advance, 1500);
    return () => window.clearTimeout(timer);
  }, [detail.isError, advance]);

  const tune = useCallback(
    (nextKey: string) => {
      if (nextKey === key) return;
      if (motion === "full") {
        setStaticOn(true);
        window.setTimeout(() => setStaticOn(false), STATIC_MS);
      }
      setPreviousKey(key);
      reveal();
      void navigate({ to: "/channels", search: { c: nextKey }, replace: true });
    },
    [key, motion, navigate, reveal],
  );

  const step = useCallback(
    (by: number) => {
      const target = stepChannel(channels, key, by);
      if (target) tune(target.key);
    },
    [channels, key, tune],
  );

  const recall = useCallback(() => {
    if (previousKey) tune(previousKey);
  }, [previousKey, tune]);

  const watchProperly = useCallback(() => {
    if (current) void navigate({ to: "/watch/$itemId", params: { itemId: String(current.id) }, search: { autoplay: true } });
  }, [current, navigate]);

  // The sleep timer: S steps it through 15, 30, 60, 90 minutes, then off.
  const cycleSleep = useCallback(() => {
    const now = Date.now();
    setTick(now);
    setSleepAt((at) => {
      const minutes = nextSleep(at === null ? null : (at - now) / 60_000);
      return minutes === null ? null : now + minutes * 60_000;
    });
    reveal();
  }, [reveal]);

  useEffect(() => {
    if (sleepAt === null) return;
    const timer = window.setInterval(() => {
      const now = Date.now();
      setTick(now);
      if (now < sleepAt) return;
      videoRef.current?.pause();
      setSleepAt(null);
      setAsleep(new Date(now));
    }, 5_000);
    return () => window.clearInterval(timer);
  }, [sleepAt]);

  // Switched back on: live again, wherever the clock has got to by now.
  const wake = useCallback(async () => {
    setAsleep(null);
    reveal();
    const playingId = current?.id;
    const fresh = (await lineup.refetch()).data;
    const video = videoRef.current;
    // Still the same video: nothing reloads it, so it's moved by hand.
    if (fresh && video && fresh.items[fresh.index]?.id === playingId) {
      video.currentTime = fresh.offsetSeconds;
      void video.play().catch(() => setBlocked(true));
    }
  }, [current?.id, lineup, reveal]);

  // Digits: wait a beat for a second one, then tune to that number.
  useEffect(() => {
    if (!digits) return;
    const timer = window.setTimeout(() => {
      const target = channels.find((candidate) => candidate.number === Number(digits));
      if (target) tune(target.key);
      setDigits("");
    }, DIGIT_MS);
    return () => window.clearTimeout(timer);
  }, [digits, channels, tune]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || isTypingTarget(event.target)) return;
      // The guide has its own keys while it's open.
      if (guideOpen) return;
      if (asleep) {
        if (event.key !== "Escape") {
          event.preventDefault();
          void wake();
        } else {
          window.history.back();
        }
        return;
      }
      switch (event.key) {
        case "ArrowUp":
        case "PageUp":
          event.preventDefault();
          step(1);
          break;
        case "ArrowDown":
        case "PageDown":
          event.preventDefault();
          step(-1);
          break;
        case "Backspace":
        case "l":
        case "L":
          event.preventDefault();
          recall();
          break;
        case "g":
        case "G":
          event.preventDefault();
          setGuideOpen(true);
          break;
        case "s":
        case "S":
          event.preventDefault();
          cycleSleep();
          break;
        case "Enter":
          event.preventDefault();
          watchProperly();
          break;
        case "m":
          setMuted((value) => !value);
          reveal();
          break;
        case "i":
          reveal();
          break;
        case "Escape":
          window.history.back();
          break;
        default:
          if (/^\d$/.test(event.key)) {
            setDigits((typed) => (typed + event.key).slice(-2));
            reveal();
          }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [asleep, cycleSleep, guideOpen, recall, reveal, step, wake, watchProperly]);

  useEffect(() => {
    if (videoRef.current) videoRef.current.muted = muted;
  }, [muted, seeked]);

  function onLoadedMetadata() {
    const video = videoRef.current;
    if (!video || !current || !data) return;
    video.muted = muted;
    // Joining part-way: where the clock is now, not when the lineup came back
    // — the video's own details took a moment to load on top of that.
    const elapsed = (Date.now() - lineup.dataUpdatedAt) / 1000;
    const offset = live ? data.offsetSeconds + elapsed : 0;
    const duration = Number.isFinite(video.duration) ? video.duration : current.durationSeconds;
    if (offset > 1 && offset < duration - 3) video.currentTime = offset;
    else setSeekedId(current.id);
    if (asleep) return;
    void video.play().then(
      () => setBlocked(false),
      // No sound without a click first, in some browsers: ask for one.
      () => setBlocked(true),
    );
  }

  const shown = osd || guideOpen || blocked;
  const remaining = current ? Math.max(0, current.durationSeconds - time) : 0;
  const sleepMinutes = sleepAt === null ? null : Math.max(1, Math.ceil((sleepAt - tick) / 60_000));

  return (
    <div
      className="fixed inset-0 z-40 select-none overflow-hidden bg-black text-white"
      onMouseMove={reveal}
      onTouchStart={(event) => {
        reveal();
        const point = event.touches[0];
        touch.current = point ? { x: point.clientX, y: point.clientY, at: Date.now() } : null;
      }}
      onTouchEnd={(event) => {
        // A quick vertical swipe is channel up (swipe up) or down.
        const start = touch.current;
        const point = event.changedTouches[0];
        touch.current = null;
        if (!start || !point || guideOpen || asleep) return;
        const dy = point.clientY - start.y;
        const dx = point.clientX - start.x;
        if (Math.abs(dy) >= SWIPE_PX && Math.abs(dy) > Math.abs(dx) * 1.5 && Date.now() - start.at <= SWIPE_MS) {
          step(dy < 0 ? 1 : -1);
        }
      }}
    >
      {detail.data && current && (
        <PlayerMedia
          item={detail.data}
          videoRef={videoRef}
          mode="playing"
          mini={false}
          seeked={seeked}
          stillOnly={false}
          castSrc={null}
          subtitleTracks={[]}
          onLoadedMetadata={onLoadedMetadata}
          onSeeked={() => setSeekedId(current.id)}
          onTimeUpdate={() => {
            const seconds = Math.floor(videoRef.current?.currentTime ?? 0);
            setClock((was) => (was?.id === current.id && was.seconds === seconds ? was : { id: current.id, seconds }));
          }}
          onPause={() => {}}
          onEnded={advance}
          onVolumeChange={() => setMuted(videoRef.current?.muted ?? false)}
          onVideoClick={reveal}
        />
      )}

      {staticOn && <div aria-hidden className="channel-static absolute inset-0 z-[2]" />}

      {/* No ident to sit beside (still loading, or off air): the switch
          stands alone, so the wall is never out of reach. */}
      {!(key && label) && (
        <ChannelsViewSwitch view="channels" className="absolute right-6 top-6 z-[4] md:right-12 md:top-10" />
      )}

      {dial.isSuccess && channels.length === 0 && !(c && AD_HOC_KEY.test(c)) && <OffAir />}
      {lineup.isError && (
        <div className="absolute inset-0 z-[3] flex flex-col items-center justify-center gap-3 text-center">
          <p className="text-2xl font-black uppercase tracking-widest text-white/50">No signal</p>
          <p className="text-sm text-white/40">Nothing on this channel can be played right now.</p>
        </div>
      )}

      {key && label && (
        <div
          className={cn(
            "pointer-events-none absolute inset-0 z-[3] transition-opacity duration-500",
            shown && !asleep ? "opacity-100" : "opacity-0",
          )}
        >
          {/* The ident, top left; the clock and LIVE, top right. */}
          <div className="absolute inset-x-0 top-0 flex items-start justify-between bg-gradient-to-b from-black/80 to-transparent px-6 pb-24 pt-6 md:px-12 md:pt-10">
            <div className="flex min-w-0 items-baseline gap-4 md:gap-6">
              <span className="text-7xl font-black leading-none tabular-nums tracking-tighter md:text-9xl">
                {digits ? digits.padEnd(2, "–") : dialEntry ? String(dialEntry.number).padStart(2, "0") : "—"}
              </span>
              <span className="min-w-0">
                <span className="block text-xs font-semibold uppercase tracking-[0.3em] text-white/50">
                  {KIND_LABELS[kind]}
                  {!dialEntry && " · off the dial"}
                </span>
                <span className="sensitive block max-w-[50vw] truncate text-2xl font-bold md:text-4xl">{label}</span>
              </span>
            </div>
            {/* Stacked on a phone, where the ident takes most of the row. */}
            <div className="flex shrink-0 flex-col-reverse items-end gap-3 pt-2 md:flex-row md:items-center">
              <ChannelsViewSwitch view="channels" />
              <div className="flex items-center gap-3 text-sm font-semibold tabular-nums">
                {sleepMinutes !== null && (
                  <span className="flex items-center gap-1.5 text-white/80">
                    <Moon className="size-3.5" />
                    {sleepMinutes} min
                  </span>
                )}
                <span className="flex items-center gap-1.5 rounded-sm bg-primary px-2 py-0.5 text-xs font-black uppercase tracking-widest text-primary-foreground">
                  <span className="size-1.5 animate-pulse rounded-full bg-current" />
                  Live
                </span>
                <span className="text-white/70">{airTime(0)}</span>
              </div>
            </div>
          </div>

          {/* Now and next, along the foot. */}
          {current && (
            <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/60 to-transparent px-6 pb-8 pt-32 md:px-12 md:pb-12">
              <div className="flex flex-wrap items-end justify-between gap-6">
                <div className="min-w-0 max-w-4xl space-y-3">
                  <span className="text-xs font-semibold uppercase tracking-[0.3em] text-primary">Now</span>
                  <h1 className="sensitive text-3xl font-black leading-[0.95] tracking-tight md:text-6xl">
                    {current.title}
                  </h1>
                  <p className="sensitive truncate text-sm text-white/70 md:text-base">
                    {[current.performers.slice(0, 3).join(", "), current.studio].filter(Boolean).join(" · ")}
                    {current.durationSeconds > 0 && <> · {remainingLabel(remaining)}</>}
                  </p>
                  <div className="h-0.5 w-full max-w-xl overflow-hidden rounded-full bg-white/20">
                    <div
                      className="h-full bg-primary"
                      style={{ width: `${Math.min(100, (time / Math.max(1, current.durationSeconds)) * 100)}%` }}
                    />
                  </div>
                  {next && next.id !== current.id && (
                    <p className="flex min-w-0 items-baseline gap-3 pt-1 text-sm">
                      <span className="text-xs font-semibold uppercase tracking-[0.3em] text-white/50">Next</span>
                      <span className="sensitive truncate font-medium">{next.title}</span>
                      <span className="shrink-0 tabular-nums text-white/50">{airTime(remaining)}</span>
                    </p>
                  )}
                </div>

                <div className="pointer-events-auto flex flex-wrap items-center gap-1">
                  <OsdButton label="Channel up (↑)" onClick={() => step(1)}>
                    <ChevronUp className="size-5" />
                  </OsdButton>
                  <OsdButton label="Channel down (↓)" onClick={() => step(-1)}>
                    <ChevronDown className="size-5" />
                  </OsdButton>
                  {previousKey && (
                    <OsdButton label="Last channel (Backspace)" onClick={recall}>
                      <Undo2 className="size-5" />
                    </OsdButton>
                  )}
                  <OsdButton label="Guide (G)" onClick={() => setGuideOpen(true)}>
                    <LayoutList className="size-5" />
                  </OsdButton>
                  <OsdButton
                    label={sleepMinutes === null ? "Sleep timer (S)" : `Sleep in ${sleepMinutes} min (S)`}
                    onClick={cycleSleep}
                    active={sleepMinutes !== null}
                  >
                    <Moon className="size-5" />
                  </OsdButton>
                  <OsdButton label="Watch from the start (Enter)" onClick={watchProperly}>
                    <Play className="size-5" />
                  </OsdButton>
                  <OsdButton label={muted ? "Sound on (M)" : "Mute (M)"} onClick={() => setMuted((value) => !value)}>
                    {muted ? <VolumeX className="size-5" /> : <Volume2 className="size-5" />}
                  </OsdButton>
                  <OsdButton label="Leave (Esc)" onClick={() => window.history.back()}>
                    <X className="size-5" />
                  </OsdButton>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {blocked && !asleep && (
        <button
          type="button"
          onClick={() => {
            void videoRef.current?.play().then(() => setBlocked(false), () => {});
          }}
          className="absolute inset-0 z-[4] flex items-center justify-center bg-black/40 text-3xl font-black uppercase tracking-[0.3em] md:text-5xl"
        >
          Tune in
        </button>
      )}

      {asleep && (
        <button
          type="button"
          onClick={() => void wake()}
          className="absolute inset-0 z-[6] flex flex-col items-center justify-center gap-4 bg-black text-center"
        >
          <span className="text-6xl font-black tracking-tighter md:text-8xl">Sweet dreams. Dirty ones.</span>
          <span className="text-sm text-white/50">
            Switched off at {asleep.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}. Press any key
            to switch back on.
          </span>
        </button>
      )}

      {guideOpen && (
        <Guide
          channels={channels}
          current={key}
          previews={hoverPreview && !discreet}
          onRefresh={dial.refetch}
          onTune={(nextKey) => {
            setGuideOpen(false);
            tune(nextKey);
          }}
          onClose={() => {
            setGuideOpen(false);
            reveal();
          }}
        />
      )}
    </div>
  );
}

function OsdButton({
  label,
  onClick,
  active = false,
  children,
}: {
  label: string;
  onClick: () => void;
  active?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      aria-pressed={active || undefined}
      className={cn(
        "rounded-full p-3 transition-colors hover:bg-white/15 hover:text-white",
        active ? "text-primary" : "text-white/80",
      )}
    >
      {children}
    </button>
  );
}

/**
 * The guide: every channel as a row across the next couple of hours, each
 * programme a block as long as it runs, with a line where now is. The
 * highlighted channel is previewed above — its clip running silently, what's
 * on and until when. Up and down choose, Enter tunes, G or Esc puts it away.
 */
function Guide({
  channels,
  current,
  previews,
  onRefresh,
  onTune,
  onClose,
}: {
  channels: Channel[];
  current: string | null;
  /** Whether clips may play (previews on, discreet mode off). */
  previews: boolean;
  onRefresh: () => unknown;
  onTune: (key: string) => void;
  onClose: () => void;
}) {
  const [selected, setSelected] = useState(() => Math.max(0, channels.findIndex((channel) => channel.key === current)));
  const [now, setNow] = useState(() => Date.now());
  const listRef = useRef<HTMLOListElement>(null);
  const start = guideStart(now);
  const highlighted = channels[selected];

  // What's on has moved on since the dial was read; read it again. Once per
  // opening: `refetch` from the query is stable.
  useEffect(() => {
    void onRefresh();
  }, [onRefresh]);

  // The now line creeps along while the guide is open.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    listRef.current?.children[selected]?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setSelected((at) => Math.min(channels.length - 1, at + 1));
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        setSelected((at) => Math.max(0, at - 1));
      } else if (event.key === "Enter") {
        event.preventDefault();
        const channel = channels[selected];
        if (channel) onTune(channel.key);
      } else if (event.key === "Escape" || event.key === "g" || event.key === "G") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [channels, selected, onTune, onClose]);

  const ticks = [0, 1, 2, 3, 4].map((n) => start + n * 30 * 60 * 1000).filter((at) => at < start + GUIDE_SPAN_MS);
  const nowLeft = ((now - start) / GUIDE_SPAN_MS) * 100;
  const highlightedNext = highlighted?.schedule[1];

  return (
    <div
      role="dialog"
      aria-label="Channel guide"
      className="animate-soft-pop absolute inset-0 z-[5] flex flex-col bg-black/90 backdrop-blur-md"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      {/* What the highlighted channel has on, large. */}
      {highlighted && (
        <div className="relative flex shrink-0 items-end gap-6 overflow-hidden px-6 pb-6 pt-10 md:px-12 md:pt-14">
          <div className="relative hidden aspect-video w-72 shrink-0 overflow-hidden rounded-lg bg-white/5 sm:block md:w-96">
            <img
              src={thumbnailUrl(highlighted.now, "medium")}
              alt=""
              className="absolute inset-0 size-full object-cover"
            />
            {previews && <PreviewClip key={highlighted.now.id} itemId={highlighted.now.id} />}
          </div>
          <div className="min-w-0 space-y-2 pb-1">
            <p className="text-xs font-semibold uppercase tracking-[0.3em] text-white/50">
              {String(highlighted.number).padStart(2, "0")} · <span className="sensitive">{highlighted.label}</span>
            </p>
            <h2 className="sensitive line-clamp-2 text-3xl font-black leading-[0.95] tracking-tight md:text-5xl">
              {highlighted.now.title}
            </h2>
            <p className="text-sm text-white/60">
              Until {airTime(highlighted.now.remainingSeconds)} · {remainingLabel(highlighted.now.remainingSeconds)}
              {highlightedNext && (
                <>
                  {" "}
                  · then <span className="sensitive text-white/80">{highlightedNext.title}</span>
                </>
              )}
            </p>
          </div>
        </div>
      )}

      {/* The grid: times along the top, a row per channel. */}
      <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-10 md:px-12">
        <div className="sticky top-0 z-[1] grid grid-cols-[4.5rem_1fr] bg-black/90 py-2 text-xs tabular-nums text-white/40 md:grid-cols-[13rem_1fr]">
          <span>{new Date(now).toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })}</span>
          <div className="relative h-4">
            {ticks.map((at) => (
              <span key={at} className="absolute -translate-x-0" style={{ left: `${((at - start) / GUIDE_SPAN_MS) * 100}%` }}>
                {new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
              </span>
            ))}
          </div>
        </div>
        <ol ref={listRef} className="divide-y divide-white/10">
          {channels.map((channel, index) => {
            const active = index === selected;
            return (
              <li
                key={channel.key}
                onMouseEnter={() => setSelected(index)}
                className="grid grid-cols-[4.5rem_1fr] items-stretch md:grid-cols-[13rem_1fr]"
              >
                <button
                  type="button"
                  onClick={() => onTune(channel.key)}
                  className={cn("flex min-w-0 items-baseline gap-3 py-3 pr-3 text-left", active ? "text-white" : "text-white/55")}
                >
                  <span className={cn("text-2xl font-black tabular-nums", active && "text-primary")}>
                    {String(channel.number).padStart(2, "0")}
                  </span>
                  <span className="sensitive hidden min-w-0 truncate text-sm font-bold md:block">{channel.label}</span>
                  {channel.key === current && <span className="sr-only">(watching)</span>}
                </button>
                <div className="relative my-1.5 min-h-12">
                  {channel.schedule.map((slot, at) => {
                    const block = guideBlock(Date.parse(slot.startsAt), slot.durationSeconds, start);
                    if (!block) return null;
                    const onNow = at === 0;
                    return (
                      <button
                        key={`${slot.id}-${slot.startsAt}`}
                        type="button"
                        onClick={() => onTune(channel.key)}
                        title={`${slot.title} · ${new Date(slot.startsAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`}
                        className={cn(
                          "absolute inset-y-0 overflow-hidden border-l border-black/60 px-2 text-left text-xs transition-colors md:text-sm",
                          onNow
                            ? active
                              ? "bg-primary/35 text-white"
                              : "bg-white/15 text-white"
                            : active
                              ? "bg-white/10 text-white/80"
                              : "bg-white/[0.04] text-white/50",
                          "hover:bg-white/20",
                        )}
                        style={{ left: `${block.left}%`, width: `${block.width}%` }}
                      >
                        <span className="sensitive block truncate pt-1.5 font-medium">{slot.title}</span>
                        <span className="block truncate text-[10px] tabular-nums text-white/40">
                          {new Date(slot.startsAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                        </span>
                      </button>
                    );
                  })}
                  {/* Now. */}
                  <span
                    aria-hidden
                    className="pointer-events-none absolute inset-y-[-6px] w-px bg-primary"
                    style={{ left: `${nowLeft}%` }}
                  />
                </div>
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}

/** Nothing to broadcast yet. */
function OffAir() {
  return (
    <div className="absolute inset-0 z-[3] flex flex-col items-center justify-center gap-6 px-8 text-center">
      <div aria-hidden className="channel-static absolute inset-0 opacity-30" />
      <p className="relative text-5xl font-black uppercase tracking-tighter md:text-8xl">Off air</p>
      <p className="relative max-w-md text-white/60">
        Nothing on, and you’re wide awake. Channels are your favourites, your top rated, what you haven't watched, each category, and up to a dozen
        performers and studios you follow. Rate, favourite or follow something and there'll be something on — or
        open any performer, studio or tag and press Channel.
      </p>
      <Link to="/" className="relative rounded-full bg-white px-6 py-2.5 text-sm font-bold text-black">
        Back home
      </Link>
    </div>
  );
}
