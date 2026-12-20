// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { ChevronDown, ChevronUp, Loader2, Play, Volume2, VolumeX, X } from "lucide-react";
import { PlayerMedia } from "@/components/mediaDetail/PlayerMedia";
import { isTypingTarget } from "@/components/mediaDetail/playerUtils";
import { useAppearance } from "@/lib/appearance";
import { fetchItem, thumbnailUrl } from "@/lib/mediaItemApi";
import { createTaste, fetchMoments, learn, rerank, signalFor, sourceLabel, type Moment } from "@/lib/moments";
import { qk } from "@/lib/queryKeys";
import { cn } from "@/lib/utils";
import { ChannelsViewSwitch } from "./ChannelsViewSwitch";

/** Fetch more once this few moments are left to come. */
const REFILL_AT = 6;
/** A vertical swipe at least this long, and no slower than this, moves on. */
const SWIPE_PX = 60;
const SWIPE_MS = 700;
/** Scroll this far to move one moment, then wait this long before the next. */
const WHEEL_PX = 50;
const WHEEL_LOCK_MS = 650;

const momentKey = (moment: Moment) => `${moment.itemId}:${moment.startSeconds}`;

/**
 * Moments: the library as a feed of short stretches, one at a time, full
 * screen (api/moments.ts). Swipe or scroll up for the next, down to go back;
 * each one plays its stretch and moves on by itself.
 *
 * What you stay on and what you swipe past re-orders what's still to come,
 * for as long as the feed is open (lib/moments.ts). Like Channels, watching
 * here records nothing — "Watch full" (Enter) is how to watch for real, from
 * the moment on screen.
 */
export function MomentsFeed() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { motion } = useAppearance();
  const videoRef = useRef<HTMLVideoElement>(null);

  const [items, setItems] = useState<Moment[]>([]);
  const [index, setIndex] = useState(0);
  const [direction, setDirection] = useState<1 | -1>(1);
  const [status, setStatus] = useState<"loading" | "ready" | "empty" | "error">("loading");
  const fetching = useRef(false);
  // Every video fetched so far, sent back so the next batch is new.
  const fetched = useRef<number[]>([]);
  const taste = useRef(createTaste());

  const [muted, setMuted] = useState(false);
  const [soundBlocked, setSoundBlocked] = useState(false);
  const [paused, setPaused] = useState(false);
  const [seekedKey, setSeekedKey] = useState<string | null>(null);
  const [clock, setClock] = useState<{ key: string; seconds: number } | null>(null);
  // Where the moment on screen has got to, read when moving on without a render.
  const now = useRef(0);
  // The moment already moved on from, so the end of a stretch can't fire twice.
  const leftKey = useRef<string | null>(null);
  const touch = useRef<{ x: number; y: number; at: number } | null>(null);
  const wheel = useRef({ sum: 0, lockedUntil: 0 });

  const current = items[index] as Moment | undefined;
  const next = items[index + 1] as Moment | undefined;
  const key = current ? momentKey(current) : null;

  const detail = useQuery({
    queryKey: qk.mediaItem.detail(current?.itemId ?? 0),
    queryFn: () => fetchItem(current!.itemId),
    enabled: current !== undefined,
  });

  // The next one's details ahead of time, so moving on doesn't wait for them.
  useEffect(() => {
    if (!next) return;
    void queryClient.prefetchQuery({ queryKey: qk.mediaItem.detail(next.itemId), queryFn: () => fetchItem(next.itemId) });
  }, [next, queryClient]);

  const refill = useCallback(async () => {
    if (fetching.current) return;
    fetching.current = true;
    try {
      const batch = await fetchMoments(fetched.current);
      fetched.current.push(...batch.map((moment) => moment.itemId));
      setItems((was) => {
        const upcoming = new Set(was.slice(index).map((moment) => moment.itemId));
        const fresh = batch.filter((moment) => !upcoming.has(moment.itemId));
        if (fresh.length === 0) return was;
        // Only what's still to come is re-ordered; what's been seen stays put for going back.
        const head = was.slice(0, index + 1);
        return [...head, ...rerank([...was.slice(index + 1), ...fresh], taste.current, was[index])];
      });
      setStatus((was) => (was === "loading" ? (batch.length > 0 ? "ready" : "empty") : was));
    } catch {
      setStatus((was) => (was === "loading" ? "error" : was));
    } finally {
      fetching.current = false;
    }
  }, [index]);

  useEffect(() => {
    if (status === "loading" || items.length - index <= REFILL_AT) void refill();
    // Only running low should fetch, not every new render of refill.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, items.length]);

  /** Learns from the moment on screen, then shows the one `by` away. */
  const go = useCallback(
    (by: 1 | -1, watchedOut = false) => {
      if (!current) return;
      if (by === 1) {
        // Nothing fetched past this one yet: wait for the batch, it's on its way.
        if (index + 1 >= items.length) {
          void refill();
          return;
        }
        if (leftKey.current === momentKey(current)) return;
        leftKey.current = momentKey(current);
        const length = Math.max(1, current.endSeconds - current.startSeconds);
        const share = watchedOut ? 1 : Math.min(1, Math.max(0, (now.current - current.startSeconds) / length));
        learn(taste.current, current, signalFor(share));
        setItems((was) => [...was.slice(0, index + 1), ...rerank(was.slice(index + 1), taste.current, current)]);
        setIndex(index + 1);
      } else {
        if (index === 0) return;
        setIndex(index - 1);
      }
      setDirection(by);
      setPaused(false);
      now.current = 0;
    },
    [current, index, items.length, refill],
  );

  // Coming back to a moment (going back) lets it be moved on from again.
  useEffect(() => {
    if (key && leftKey.current === key) leftKey.current = null;
  }, [key]);

  const watchFull = useCallback(() => {
    if (!current) return;
    learn(taste.current, current, signalFor(0, true));
    const from = Math.max(current.startSeconds, Math.floor(now.current));
    void navigate({
      to: "/watch/$itemId",
      params: { itemId: String(current.itemId) },
      search: { autoplay: true, t: from },
    });
  }, [current, navigate]);

  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      void video.play().catch(() => {});
      setPaused(false);
    } else {
      video.pause();
      setPaused(true);
    }
  }, []);

  const unmute = useCallback(() => {
    const video = videoRef.current;
    setMuted(false);
    setSoundBlocked(false);
    if (video) {
      video.muted = false;
      void video.play().catch(() => {});
    }
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || isTypingTarget(event.target)) return;
      switch (event.key) {
        case "ArrowDown":
        case "PageDown":
        case "j":
          event.preventDefault();
          go(1);
          break;
        case "ArrowUp":
        case "PageUp":
        case "k":
          event.preventDefault();
          go(-1);
          break;
        case " ":
          event.preventDefault();
          togglePlay();
          break;
        case "Enter":
          event.preventDefault();
          watchFull();
          break;
        case "m":
          if (muted || soundBlocked) unmute();
          else setMuted(true);
          break;
        case "Escape":
          window.history.back();
          break;
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [go, muted, soundBlocked, togglePlay, unmute, watchFull]);

  useEffect(() => {
    if (videoRef.current) videoRef.current.muted = muted || soundBlocked;
  }, [muted, soundBlocked, key]);

  function onLoadedMetadata() {
    const video = videoRef.current;
    if (!video || !current) return;
    video.muted = muted || soundBlocked;
    video.currentTime = current.startSeconds;
    now.current = current.startSeconds;
    void video.play().catch(() => {
      // No sound without a click first, in some browsers: play silently and ask.
      video.muted = true;
      setSoundBlocked(true);
      void video.play().catch(() => setPaused(true));
    });
  }

  function onTimeUpdate() {
    const video = videoRef.current;
    if (!video || !current || !key) return;
    now.current = video.currentTime;
    const seconds = Math.floor(video.currentTime);
    setClock((was) => (was?.key === key && was.seconds === seconds ? was : { key, seconds }));
    if (seekedKey === key && video.currentTime >= current.endSeconds) go(1, true);
  }

  const elapsed = current && clock?.key === key ? Math.max(0, clock.seconds - current.startSeconds) : 0;
  const length = current ? Math.max(1, current.endSeconds - current.startSeconds) : 1;
  const animate = motion === "full";

  return (
    <div
      className="fixed inset-0 z-40 select-none overflow-hidden bg-black text-white"
      onWheel={(event) => {
        const state = wheel.current;
        if (Date.now() < state.lockedUntil) return;
        state.sum += event.deltaY;
        if (Math.abs(state.sum) < WHEEL_PX) return;
        go(state.sum > 0 ? 1 : -1);
        state.sum = 0;
        state.lockedUntil = Date.now() + WHEEL_LOCK_MS;
      }}
      onTouchStart={(event) => {
        const point = event.touches[0];
        touch.current = point ? { x: point.clientX, y: point.clientY, at: Date.now() } : null;
      }}
      onTouchEnd={(event) => {
        const start = touch.current;
        const point = event.changedTouches[0];
        touch.current = null;
        if (!start || !point) return;
        const dy = point.clientY - start.y;
        const dx = point.clientX - start.x;
        if (Math.abs(dy) >= SWIPE_PX && Math.abs(dy) > Math.abs(dx) * 1.5 && Date.now() - start.at <= SWIPE_MS) {
          go(dy < 0 ? 1 : -1);
        }
      }}
    >
      {current && detail.data && detail.data.id === current.itemId && (
        <div
          key={key}
          className={cn("absolute inset-0", animate && (direction === 1 ? "moment-in-up" : "moment-in-down"))}
        >
          <PlayerMedia
            item={detail.data}
            videoRef={videoRef}
            mode="playing"
            mini={false}
            seeked={seekedKey === key}
            stillOnly={false}
            castSrc={null}
            subtitleTracks={[]}
            onLoadedMetadata={onLoadedMetadata}
            onSeeked={() => setSeekedKey(key)}
            onTimeUpdate={onTimeUpdate}
            onPause={() => {}}
            onEnded={() => go(1, true)}
            onVolumeChange={() => {}}
            onVideoClick={togglePlay}
          />
        </div>
      )}

      {/* Waiting on the video's details: its still, so the change is instant. */}
      {current && !(detail.data && detail.data.id === current.itemId) && (
        <img
          src={thumbnailUrl({ id: current.itemId, thumbnailFile: current.thumbnailFile }, "large")}
          alt=""
          className="absolute inset-0 size-full object-contain"
        />
      )}

      {status === "loading" && (
        <div className="absolute inset-0 flex items-center justify-center">
          <Loader2 className="size-8 animate-spin text-white/40" />
        </div>
      )}
      {status === "empty" && (
        <FeedMessage title="Nothing here yet" detail="Approve some videos from the Inbox and they'll turn up here." />
      )}
      {status === "error" && (
        <FeedMessage title="No signal" detail="The moments couldn't be loaded. Try again in a moment." />
      )}

      {/* Top: the ident and the way out. */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-[3] flex items-start justify-between bg-gradient-to-b from-black/70 to-transparent px-6 pb-20 pt-6 md:px-12 md:pt-10">
        <span className="text-xs font-semibold uppercase tracking-[0.3em] text-white/60">Moments</span>
        <div className="pointer-events-auto flex items-center gap-2">
          <ChannelsViewSwitch view="moments" />
          <button
            type="button"
            onClick={() => window.history.back()}
            aria-label="Leave (Esc)"
            title="Leave (Esc)"
            className="rounded-full p-2 text-white/80 transition-colors hover:bg-white/15 hover:text-white"
          >
            <X className="size-5" />
          </button>
        </div>
      </div>

      {current && (
        <>
          {/* Foot: what this is, big, over a scrim. */}
          <div className="pointer-events-none absolute inset-x-0 bottom-0 z-[3] bg-gradient-to-t from-black/90 via-black/50 to-transparent px-6 pb-10 pt-40 md:px-12 md:pb-14">
            <div className="max-w-4xl space-y-3 pr-16 md:pr-24">
              <p className="text-xs font-semibold uppercase tracking-[0.3em] text-primary">
                {sourceLabel(current)}
                {current.label && current.label !== sourceLabel(current) && (
                  <span className="sensitive text-white/70"> · {current.label}</span>
                )}
              </p>
              <h1 className="sensitive text-4xl font-black leading-[0.95] tracking-tight md:text-7xl">{current.title}</h1>
              {(current.performers.length > 0 || current.studio) && (
                <p className="sensitive truncate text-sm text-white/70 md:text-lg">
                  {[
                    current.performers
                      .slice(0, 3)
                      .map((p) => p.name)
                      .join(", "),
                    current.studio?.name,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              )}
            </div>
          </div>

          {/* The stretch's own progress, edge to edge. */}
          <div className="pointer-events-none absolute inset-x-0 bottom-0 z-[4] h-1 bg-white/15">
            <div
              className="h-full bg-primary transition-[width] duration-500 ease-linear"
              style={{ width: `${Math.min(100, (elapsed / length) * 100)}%` }}
            />
          </div>

          {/* The rail, right: back, on, watch it all, sound. */}
          <div className="absolute bottom-10 right-4 z-[5] flex flex-col items-center gap-2 md:bottom-14 md:right-10">
            <RailButton label="Previous (↑)" onClick={() => go(-1)} disabled={index === 0}>
              <ChevronUp className="size-6" />
            </RailButton>
            <RailButton label="Next (↓)" onClick={() => go(1)} disabled={!next}>
              <ChevronDown className="size-6" />
            </RailButton>
            <RailButton label="Watch full (Enter)" onClick={watchFull} primary>
              <Play className="size-6 fill-current" />
            </RailButton>
            <RailButton
              label={muted || soundBlocked ? "Sound on (M)" : "Mute (M)"}
              onClick={() => (muted || soundBlocked ? unmute() : setMuted(true))}
            >
              {muted || soundBlocked ? <VolumeX className="size-6" /> : <Volume2 className="size-6" />}
            </RailButton>
          </div>

          {paused && (
            <button
              type="button"
              onClick={togglePlay}
              aria-label="Play"
              className="absolute inset-0 z-[2] flex items-center justify-center"
            >
              <Play className="size-20 fill-white/80 text-white/80" />
            </button>
          )}

          {soundBlocked && !muted && (
            <button
              type="button"
              onClick={unmute}
              className="absolute left-1/2 top-24 z-[5] -translate-x-1/2 rounded-full bg-black/70 px-5 py-2 text-sm font-semibold uppercase tracking-[0.2em] backdrop-blur hover:bg-black/90"
            >
              Tap for sound
            </button>
          )}
        </>
      )}
    </div>
  );
}

function FeedMessage({ title, detail }: { title: string; detail: string }) {
  return (
    <div className="absolute inset-0 z-[2] flex flex-col items-center justify-center gap-3 px-6 text-center">
      <p className="text-3xl font-black uppercase tracking-widest text-white/50 md:text-5xl">{title}</p>
      <p className="text-sm text-white/40">{detail}</p>
    </div>
  );
}

function RailButton({
  label,
  onClick,
  disabled = false,
  primary = false,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  primary?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className={cn(
        "flex size-12 items-center justify-center rounded-full backdrop-blur transition-colors disabled:opacity-30 md:size-14",
        primary ? "bg-primary text-primary-foreground hover:bg-primary/90" : "bg-black/40 text-white/90 hover:bg-white/20",
      )}
    >
      {children}
    </button>
  );
}
