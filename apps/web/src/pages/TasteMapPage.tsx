// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Maximize2, Minus, Plus } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { PageBody } from "@/components/PageBody";
import { YouTabs } from "@/components/YouTabs";
import { formatWatchTime } from "@/lib/insights";
import { fetchPerformerNetwork, performerImageUrl } from "@/lib/performerApi";
import { qk } from "@/lib/queryKeys";
import { layoutTasteMap, type MapPerformer, type MapStudio } from "@/lib/tasteMap";
import { cn } from "@/lib/utils";

type View = { x: number; y: number; k: number };

const MIN_K = 0.15;
const MAX_K = 6;
const clampK = (k: number) => Math.min(MAX_K, Math.max(MIN_K, k));

/**
 * Your whole library as one picture: every performer a circle, sized by
 * how long you've watched them, sitting in the studio they have most videos
 * from. Drag to move about, scroll or pinch to zoom, tap a circle to open
 * them. The faded ones you've never watched.
 */
export function TasteMapPage() {
  const navigate = useNavigate();
  const { data, isLoading } = useQuery({
    queryKey: qk.performers.network("studios"),
    queryFn: () => fetchPerformerNetwork("studios"),
  });
  const map = useMemo(() => (data ? layoutTasteMap(data) : null), [data]);

  const frame = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [view, setView] = useState<View | null>(null);
  const [hovered, setHovered] = useState<{ performer?: MapPerformer; studio?: MapStudio } | null>(null);
  const drag = useRef<{ x: number; y: number; moved: number; id: number } | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<number | null>(null);

  useEffect(() => {
    const node = frame.current;
    if (!node) return;
    const observer = new ResizeObserver(() => setSize({ w: node.clientWidth, h: node.clientHeight }));
    observer.observe(node);
    setSize({ w: node.clientWidth, h: node.clientHeight });
    return () => observer.disconnect();
  }, [map]);

  const fitted = useMemo<View | null>(() => {
    if (!map || size.w === 0) return null;
    const k = clampK(Math.min(size.w, size.h) / (2 * map.radius + 60));
    return { x: size.w / 2, y: size.h / 2, k };
  }, [map, size.w, size.h]);
  const current = view ?? fitted;

  // Native, not React's: a wheel listener has to be active to stop the page
  // scrolling while the map zooms.
  useEffect(() => {
    const node = frame.current;
    if (!node || !fitted) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = node.getBoundingClientRect();
      const px = event.clientX - rect.left;
      const py = event.clientY - rect.top;
      setView((prev) => {
        const from = prev ?? fitted;
        const k = clampK(from.k * Math.exp(-event.deltaY * 0.0015));
        return { k, x: px - (px - from.x) * (k / from.k), y: py - (py - from.y) * (k / from.k) };
      });
    };
    node.addEventListener("wheel", onWheel, { passive: false });
    return () => node.removeEventListener("wheel", onWheel);
  }, [fitted]);

  function zoomBy(factor: number) {
    if (!current) return;
    const k = clampK(current.k * factor);
    const cx = size.w / 2;
    const cy = size.h / 2;
    setView({ k, x: cx - (cx - current.x) * (k / current.k), y: cy - (cy - current.y) * (k / current.k) });
  }

  function onPointerDown(event: React.PointerEvent) {
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.current.size === 1) {
      drag.current = { x: event.clientX, y: event.clientY, moved: 0, id: event.pointerId };
    } else if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      pinch.current = Math.hypot(a.x - b.x, a.y - b.y);
    }
  }

  function onPointerMove(event: React.PointerEvent) {
    if (!pointers.current.has(event.pointerId) || !current) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.current.size === 2 && pinch.current) {
      const [a, b] = [...pointers.current.values()];
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      const rect = frame.current!.getBoundingClientRect();
      const px = (a.x + b.x) / 2 - rect.left;
      const py = (a.y + b.y) / 2 - rect.top;
      const k = clampK(current.k * (distance / pinch.current));
      pinch.current = distance;
      if (drag.current) drag.current.moved = Infinity;
      setView({ k, x: px - (px - current.x) * (k / current.k), y: py - (py - current.y) * (k / current.k) });
      return;
    }
    const d = drag.current;
    if (!d || d.id !== event.pointerId) return;
    const dx = event.clientX - d.x;
    const dy = event.clientY - d.y;
    d.x = event.clientX;
    d.y = event.clientY;
    d.moved += Math.abs(dx) + Math.abs(dy);
    if (d.moved > 4) {
      frame.current?.setPointerCapture(event.pointerId);
      setView({ ...current, x: current.x + dx, y: current.y + dy });
    }
  }

  function onPointerUp(event: React.PointerEvent) {
    pointers.current.delete(event.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
  }

  /** A tap, not the end of a drag. */
  function tapped(): boolean {
    const moved = drag.current?.moved ?? 0;
    return moved <= 4;
  }

  const performers = map?.studios.flatMap((s) => s.performers) ?? [];
  const watchedCount = performers.filter((p) => p.watchedSeconds > 0).length;
  const topStudio = map?.studios.find((s) => s.id !== null && s.watchedSeconds > 0);
  const totalWatched = performers.reduce((sum, p) => sum + p.watchedSeconds, 0);

  return (
    <AppShell title="Taste map" ownHeading actions={<YouTabs />}>
      <PageBody className="space-y-8 pb-16 md:pt-[calc(60px+1rem)]">
        <header className="space-y-4 text-center">
          <p className="text-xs font-semibold uppercase tracking-[0.35em] text-primary">Taste map</p>
          <h1 className="text-5xl font-black leading-[0.92] tracking-tighter md:text-7xl">What you actually watch</h1>
          <p className="mx-auto max-w-2xl text-sm text-muted-foreground md:text-base">
            {isLoading || !map ? (
              "Drawing your map…"
            ) : (
              <>
                <span className="font-semibold text-foreground">{performers.length}</span> performers across{" "}
                <span className="font-semibold text-foreground">{map.studios.filter((s) => s.id !== null).length}</span>{" "}
                studios. You've watched <span className="font-semibold text-foreground">{watchedCount}</span> of them.
                {topStudio && totalWatched > 0 && (
                  <>
                    {" "}
                    <span className="sensitive font-semibold text-foreground">{topStudio.name}</span> takes{" "}
                    {Math.round((topStudio.watchedSeconds / totalWatched) * 100)}% of your time.
                  </>
                )}
              </>
            )}
          </p>
        </header>

        <div className="relative -mx-6 md:-mx-14">
          <div
            ref={frame}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            className="h-[72vh] cursor-grab touch-none select-none overflow-hidden active:cursor-grabbing"
          >
            {map && current && (
              <svg width={size.w} height={size.h} className="block">
                <defs>
                  <clipPath id="taste-circle" clipPathUnits="objectBoundingBox">
                    <circle cx="0.5" cy="0.5" r="0.5" />
                  </clipPath>
                  <radialGradient id="taste-studio" cx="50%" cy="50%" r="50%">
                    <stop offset="0%" stopColor="var(--color-primary)" stopOpacity="0.07" />
                    <stop offset="100%" stopColor="var(--color-primary)" stopOpacity="0" />
                  </radialGradient>
                </defs>
                <g transform={`translate(${current.x} ${current.y}) scale(${current.k})`}>
                  {map.studios.map((studio) => (
                    <StudioCluster
                      key={studio.id ?? "none"}
                      studio={studio}
                      k={current.k}
                      active={hovered?.studio === studio}
                      onHover={(on) => setHovered(on ? { studio } : null)}
                      onOpen={() => {
                        if (tapped() && studio.id !== null) {
                          void navigate({ to: "/studio/$studioId", params: { studioId: String(studio.id) } });
                        }
                      }}
                    />
                  ))}
                  {performers.map((performer) => (
                    <PerformerDot
                      key={performer.id}
                      performer={performer}
                      k={current.k}
                      active={hovered?.performer === performer}
                      onHover={(on) => setHovered(on ? { performer } : null)}
                      onOpen={() => {
                        if (tapped()) {
                          void navigate({
                            to: "/performer/$performerId",
                            params: { performerId: String(performer.id) },
                          });
                        }
                      }}
                    />
                  ))}
                </g>
              </svg>
            )}
          </div>

          {/* What the pointer is over, in a corner rather than under it, so it
              never hides the circle you're looking at. */}
          <div className="pointer-events-none absolute left-6 top-4 min-h-12 md:left-14">
            {hovered?.performer && (
              <div className="animate-fade-in space-y-0.5">
                <p className="sensitive text-lg font-bold tracking-tight">{hovered.performer.name}</p>
                <p className="text-xs text-muted-foreground">
                  {hovered.performer.watchedSeconds > 0
                    ? `${formatWatchTime(hovered.performer.watchedSeconds)} watched`
                    : "Never watched"}{" "}
                  · {hovered.performer.videoCount} {hovered.performer.videoCount === 1 ? "video" : "videos"}
                </p>
              </div>
            )}
            {hovered?.studio && (
              <div className="animate-fade-in space-y-0.5">
                <p className="sensitive text-lg font-bold tracking-tight">{hovered.studio.name}</p>
                <p className="text-xs text-muted-foreground">
                  {hovered.studio.performers.length} performers
                  {hovered.studio.watchedSeconds > 0 && ` · ${formatWatchTime(hovered.studio.watchedSeconds)} watched`}
                </p>
              </div>
            )}
          </div>

          <div className="absolute bottom-4 right-6 flex flex-col gap-1.5 md:right-14">
            {(
              [
                ["Zoom in", Plus, () => zoomBy(1.4)],
                ["Zoom out", Minus, () => zoomBy(1 / 1.4)],
                ["Fit everything", Maximize2, () => setView(null)],
              ] as const
            ).map(([label, Icon, run]) => (
              <button
                key={label}
                type="button"
                onClick={run}
                aria-label={label}
                title={label}
                className="flex size-9 items-center justify-center rounded-full bg-secondary/80 text-muted-foreground backdrop-blur transition-colors hover:text-foreground"
              >
                <Icon className="size-4" />
              </button>
            ))}
          </div>

          <div className="pointer-events-none absolute bottom-4 left-6 flex items-center gap-5 text-[11px] uppercase tracking-[0.2em] text-muted-foreground md:left-14">
            <span className="flex items-center gap-2">
              <span className="size-2 rounded-full bg-foreground/80" />
              <span className="size-3.5 rounded-full bg-foreground/80" />
              More watched
            </span>
            <span className="flex items-center gap-2">
              <span className="size-3 rounded-full bg-foreground/25" />
              Never watched
            </span>
          </div>
        </div>
      </PageBody>
    </AppShell>
  );
}

function StudioCluster({
  studio,
  k,
  active,
  onHover,
  onOpen,
}: {
  studio: MapStudio;
  k: number;
  active: boolean;
  onHover: (on: boolean) => void;
  onOpen: () => void;
}) {
  // Names at a size that reads on screen whatever the zoom, and only for
  // clusters big enough on screen to carry one.
  const fontSize = Math.min(28, 13 / k);
  const showName = studio.r * k > 38;
  return (
    <g
      onPointerEnter={() => onHover(true)}
      onPointerLeave={() => onHover(false)}
      onClick={onOpen}
      className={cn(studio.id !== null && "cursor-pointer")}
    >
      <circle cx={studio.x} cy={studio.y} r={studio.r} fill="url(#taste-studio)" />
      <circle
        cx={studio.x}
        cy={studio.y}
        r={studio.r}
        fill="none"
        strokeWidth={1 / k}
        className={cn("transition-colors", active ? "stroke-primary/70" : "stroke-foreground/10")}
      />
      {showName && (
        <text
          x={studio.x}
          y={studio.y - studio.r - fontSize * 0.5}
          textAnchor="middle"
          fontSize={fontSize}
          className={cn(
            "sensitive fill-muted-foreground font-semibold uppercase tracking-[0.2em]",
            active && "fill-primary",
          )}
        >
          {studio.name}
        </text>
      )}
    </g>
  );
}

function PerformerDot({
  performer,
  k,
  active,
  onHover,
  onOpen,
}: {
  performer: MapPerformer;
  k: number;
  active: boolean;
  onHover: (on: boolean) => void;
  onOpen: () => void;
}) {
  const image = performerImageUrl(performer.node, "avatar");
  const watched = performer.watchedSeconds > 0;
  const { x, y, r } = performer;
  const showName = r * k > 22;
  const fontSize = Math.min(r * 0.42, 12 / k);
  return (
    <g
      onPointerEnter={(event) => {
        event.stopPropagation();
        onHover(true);
      }}
      onPointerLeave={() => onHover(false)}
      onClick={(event) => {
        event.stopPropagation();
        onOpen();
      }}
      className={cn("cursor-pointer transition-opacity", !watched && "opacity-30 hover:opacity-80")}
    >
      <circle cx={x} cy={y} r={r} className="fill-secondary" />
      {image ? (
        <image
          href={image}
          x={x - r}
          y={y - r}
          width={r * 2}
          height={r * 2}
          preserveAspectRatio="xMidYMid slice"
          clipPath="url(#taste-circle)"
          className={cn("sensitive", !watched && "grayscale")}
        />
      ) : (
        <text x={x} y={y} textAnchor="middle" dominantBaseline="central" fontSize={r * 0.8} className="fill-muted-foreground font-bold">
          {performer.name.charAt(0)}
        </text>
      )}
      <circle
        cx={x}
        cy={y}
        r={r}
        fill="none"
        strokeWidth={(active ? 2.5 : 1) / k}
        className={cn(active ? "stroke-primary" : watched ? "stroke-foreground/25" : "stroke-foreground/10")}
      />
      {showName && (
        <text
          x={x}
          y={y + r + fontSize * 1.2}
          textAnchor="middle"
          fontSize={fontSize}
          className={cn("sensitive pointer-events-none font-medium", active ? "fill-primary" : "fill-foreground/80")}
        >
          {performer.name}
        </text>
      )}
    </g>
  );
}
