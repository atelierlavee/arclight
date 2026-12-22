// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Crosshair, Maximize2, Minus, Pencil, Plus, Search, X } from "lucide-react";
import { PreviewClip } from "@/components/PreviewClip";
import { openDetails } from "@/lib/appEvents";
import { useAppearance, useLightTheme } from "@/lib/appearance";
import { fetchMapHighlight, renameRegion, type MapLayout } from "@/lib/mapApi";
import { thumbnailUrl } from "@/lib/mediaItemApi";
import { qk } from "@/lib/queryKeys";
import { cn, formatDuration } from "@/lib/utils";
import { drawMap, drawMinimap, type Lens } from "./drawMap";
import {
  centreOn,
  findByTitle,
  fitView,
  PointIndex,
  POSTER_K,
  regionHue,
  toMap,
  zoomAt,
  type MapPoint,
  type View,
} from "./mapView";

const MINIMAP = 148;
const LENSES: { value: Lens; label: string; title: string }[] = [
  { value: "regions", label: "Regions", title: "Every scene, by region" },
  { value: "taste", label: "Your taste", title: "Brighter where your taste is" },
  { value: "unexplored", label: "Unexplored", title: "Unwatched scenes in regions you rarely visit" },
];

/**
 * The library map on a canvas: pan by dragging, zoom with the wheel, a pinch
 * or + and −; regions and their names far out, posters close in. Hover shows
 * a scene, a click opens it. A search box flies to a title or lights up a
 * muse, tag or studio; the lens shows the map by region, by your taste or by
 * what you've left unexplored.
 */
export function LibraryMap({ layout, hereId }: { layout: MapLayout; hereId: number | null }) {
  const { discreet, hoverPreview } = useAppearance();
  const light = useLightTheme();
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const minimapRef = useRef<HTMLCanvasElement>(null);
  const viewRef = useRef<View>({ k: 1, x: 0, y: 0 });
  const sizeRef = useRef({ width: 0, height: 0 });
  const frame = useRef<number | null>(null);
  const placed = useRef(false);

  const [lens, setLens] = useState<Lens>("regions");
  const [hovered, setHovered] = useState<{ point: MapPoint; sx: number; sy: number } | null>(null);
  const [query, setQuery] = useState("");
  const [lit, setLit] = useState<{ label: string; ids: Set<number> } | null>(null);
  const [zoom, setZoom] = useState(1);

  const points = layout.points;
  const regions = layout.regions;
  const index = useMemo(() => new PointIndex(points), [points]);
  const hasTaste = points.some((p) => p.taste !== null);
  const here = hereId !== null && points.some((p) => p.id === hereId) ? hereId : null;

  const draw = useCallback(() => {
    frame.current = null;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const { width, height } = sizeRef.current;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawMap(ctx, {
      view: viewRef.current,
      width,
      height,
      points,
      regions,
      lens,
      highlight: lit?.ids ?? null,
      hoveredId: hovered?.point.id ?? null,
      hereId: here,
      discreet,
      light,
      onImage: () => request(),
    });
    const mini = minimapRef.current?.getContext("2d");
    if (mini) {
      mini.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawMinimap(mini, MINIMAP, points, viewRef.current, width, height, light);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [points, regions, lens, lit, hovered, here, discreet, light]);

  const request = useCallback(() => {
    if (frame.current === null) frame.current = requestAnimationFrame(() => draw());
  }, [draw]);

  useEffect(() => {
    request();
  }, [request]);

  const setView = useCallback(
    (view: View) => {
      viewRef.current = view;
      setZoom(view.k);
      request();
    },
    [request],
  );

  const fit = useCallback(() => {
    const { width, height } = sizeRef.current;
    setView(fitView(points, width, height));
  }, [points, setView]);

  const flyTo = useCallback(
    (x: number, y: number, k = POSTER_K + 1) => {
      const { width, height } = sizeRef.current;
      setView(centreOn(x, y, width, height, k));
    },
    [setView],
  );

  // Size the canvas to its box, sharp on a Retina screen; place the view once.
  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;
    const resize = () => {
      const { width, height } = container.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      sizeRef.current = { width, height };
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      if (!placed.current && width > 0 && points.length > 0) {
        placed.current = true;
        const start = here !== null ? points.find((p) => p.id === here) : undefined;
        if (start) setView(centreOn(start.x, start.y, width, height, 3));
        else setView(fitView(points, width, height));
      }
      request();
    };
    resize();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(resize);
    observer?.observe(container);
    const mini = minimapRef.current;
    if (mini) {
      const dpr = window.devicePixelRatio || 1;
      mini.width = MINIMAP * dpr;
      mini.height = MINIMAP * dpr;
    }
    return () => observer?.disconnect();
  }, [points, here, request, setView]);

  // Drag to pan, wheel or pinch to zoom, click to open, hover to look.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const pointers = new Map<number, { x: number; y: number }>();
    let dragged = 0;
    let pinch: number | null = null;
    const local = (event: { clientX: number; clientY: number }) => {
      const rect = canvas.getBoundingClientRect();
      return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    };
    const hitAt = (sx: number, sy: number) => {
      const view = viewRef.current;
      const [mx, my] = toMap(view, sx, sy);
      const radius = view.k >= POSTER_K ? Math.min(220, 9 * view.k) / 2 / view.k : 8 / view.k;
      return index.nearest(mx, my, radius);
    };

    const down = (event: PointerEvent) => {
      canvas.setPointerCapture(event.pointerId);
      pointers.set(event.pointerId, local(event));
      dragged = 0;
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinch = Math.hypot(a.x - b.x, a.y - b.y);
      }
    };
    const move = (event: PointerEvent) => {
      const at = local(event);
      const before = pointers.get(event.pointerId);
      if (!before) {
        const hit = hitAt(at.x, at.y);
        setHovered((current) =>
          hit ? (current?.point.id === hit.id ? { ...current, sx: at.x, sy: at.y } : { point: hit, sx: at.x, sy: at.y }) : null,
        );
        canvas.style.cursor = hit ? "pointer" : "grab";
        return;
      }
      pointers.set(event.pointerId, at);
      if (pointers.size === 2 && pinch !== null) {
        const [a, b] = [...pointers.values()];
        const distance = Math.hypot(a.x - b.x, a.y - b.y);
        setView(zoomAt(viewRef.current, (a.x + b.x) / 2, (a.y + b.y) / 2, distance / pinch));
        pinch = distance;
        dragged += 10;
        return;
      }
      const dx = at.x - before.x;
      const dy = at.y - before.y;
      dragged += Math.abs(dx) + Math.abs(dy);
      if (dragged > 3) {
        setHovered(null);
        canvas.style.cursor = "grabbing";
        const view = viewRef.current;
        setView({ ...view, x: view.x + dx, y: view.y + dy });
      }
    };
    const up = (event: PointerEvent) => {
      const at = local(event);
      pointers.delete(event.pointerId);
      if (pointers.size < 2) pinch = null;
      canvas.style.cursor = "grab";
      if (dragged <= 3 && pointers.size === 0) {
        const hit = hitAt(at.x, at.y);
        if (hit) openDetails(hit.id);
      }
    };
    const leave = () => setHovered(null);
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const at = local(event);
      // A trackpad pinch arrives as a wheel with ctrlKey; both zoom.
      const factor = Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0015));
      setView(zoomAt(viewRef.current, at.x, at.y, factor));
    };
    canvas.addEventListener("pointerdown", down);
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerup", up);
    canvas.addEventListener("pointercancel", up);
    canvas.addEventListener("pointerleave", leave);
    canvas.addEventListener("wheel", wheel, { passive: false });
    return () => {
      canvas.removeEventListener("pointerdown", down);
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerup", up);
      canvas.removeEventListener("pointercancel", up);
      canvas.removeEventListener("pointerleave", leave);
      canvas.removeEventListener("wheel", wheel);
    };
  }, [index, setView]);

  // Arrows pan, + and − zoom, 0 fits, Escape clears what's lit.
  const onKeyDown = (event: React.KeyboardEvent) => {
    if ((event.target as HTMLElement).tagName === "INPUT") return;
    const { width, height } = sizeRef.current;
    const view = viewRef.current;
    const step = 80;
    const keys: Record<string, () => void> = {
      ArrowLeft: () => setView({ ...view, x: view.x + step }),
      ArrowRight: () => setView({ ...view, x: view.x - step }),
      ArrowUp: () => setView({ ...view, y: view.y + step }),
      ArrowDown: () => setView({ ...view, y: view.y - step }),
      "+": () => setView(zoomAt(view, width / 2, height / 2, 1.4)),
      "=": () => setView(zoomAt(view, width / 2, height / 2, 1.4)),
      "-": () => setView(zoomAt(view, width / 2, height / 2, 1 / 1.4)),
      "0": fit,
      Escape: () => setLit(null),
    };
    const action = keys[event.key];
    if (action) {
      event.preventDefault();
      action();
    }
  };

  const titleMatches = useMemo(() => (query.trim().length >= 2 ? findByTitle(points, query, 6) : []), [points, query]);
  const { data: highlight } = useQuery({
    queryKey: qk.map.highlight(query.trim()),
    queryFn: () => fetchMapHighlight(query.trim()),
    enabled: query.trim().length >= 2,
    staleTime: 60_000,
  });

  const lightUp = (label: string, ids: number[]) => {
    setLit({ label, ids: new Set(ids) });
    setQuery("");
    const chosen = points.filter((p) => ids.includes(p.id));
    const { width, height } = sizeRef.current;
    if (chosen.length) setView(fitView(chosen, width, height, 96));
  };

  const onMinimap = (event: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / MINIMAP) * 1000;
    const y = ((event.clientY - rect.top) / MINIMAP) * 1000;
    flyTo(x, y, viewRef.current.k);
  };

  return (
    <div
      ref={containerRef}
      tabIndex={0}
      onKeyDown={onKeyDown}
      aria-label="Library map. Drag to move, scroll to zoom, arrow keys and plus and minus work too."
      className="relative h-full w-full overflow-hidden bg-[radial-gradient(ellipse_at_center,rgba(40,24,48,0.55),transparent_70%)] outline-none"
    >
      <canvas ref={canvasRef} role="img" aria-label="Map of the library" className="absolute inset-0 cursor-grab touch-none" />

      {/* Search, lens and zoom. */}
      <div className="pointer-events-none absolute inset-x-3 top-3 flex flex-wrap items-start gap-2">
        <div className="pointer-events-auto relative w-72 max-w-full">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") setQuery("");
              if (event.key === "Enter" && titleMatches[0]) {
                flyTo(titleMatches[0].x, titleMatches[0].y);
                setQuery("");
              }
            }}
            placeholder="Find a scene, muse, tag or studio"
            aria-label="Find on the map"
            className="h-10 w-full rounded-full border border-border bg-background/80 pl-9 pr-3 text-sm outline-none backdrop-blur-md focus:ring-1 focus:ring-ring"
          />
          {query.trim().length >= 2 && (titleMatches.length > 0 || highlight?.match) && (
            <ul className="absolute inset-x-0 top-12 z-10 overflow-hidden rounded-xl border border-border bg-popover/95 py-1 text-sm shadow-xl backdrop-blur-md">
              {highlight?.match && highlight.ids.length > 0 && (
                <li>
                  <button
                    type="button"
                    onClick={() => lightUp(highlight.match!.name, highlight.ids)}
                    className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-accent"
                  >
                    <span className="sensitive truncate">
                      Light up {highlight.match.kind}: <strong>{highlight.match.name}</strong>
                    </span>
                    <span className="shrink-0 text-xs text-muted-foreground">{highlight.ids.length}</span>
                  </button>
                </li>
              )}
              {titleMatches.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    onClick={() => {
                      flyTo(p.x, p.y);
                      setQuery("");
                    }}
                    className="sensitive block w-full truncate px-3 py-2 text-left hover:bg-accent"
                  >
                    {p.title}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div role="radiogroup" aria-label="Lens" className="pointer-events-auto flex h-10 items-center gap-0.5 rounded-full border border-border bg-background/80 p-1 backdrop-blur-md">
          {LENSES.filter((l) => l.value !== "taste" || hasTaste).map((l) => (
            <button
              key={l.value}
              type="button"
              role="radio"
              aria-checked={lens === l.value}
              title={l.title}
              onClick={() => setLens(l.value)}
              className={cn(
                "h-8 rounded-full px-3 text-xs font-medium transition-colors",
                lens === l.value ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {l.label}
            </button>
          ))}
        </div>

        {lit && (
          <button
            type="button"
            onClick={() => setLit(null)}
            className="pointer-events-auto flex h-10 items-center gap-2 rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground"
          >
            <span className="sensitive">
              {lit.label} · {lit.ids.size}
            </span>
            <X className="size-3.5" aria-label="Clear" />
          </button>
        )}

        <div className="pointer-events-auto ml-auto flex items-center gap-1 rounded-full border border-border bg-background/80 p-1 backdrop-blur-md">
          <IconButton label="Zoom out" onClick={() => setView(zoomAt(viewRef.current, sizeRef.current.width / 2, sizeRef.current.height / 2, 1 / 1.4))}>
            <Minus className="size-4" />
          </IconButton>
          <span className="w-10 text-center text-[11px] tabular-nums text-muted-foreground">{zoom.toFixed(1)}×</span>
          <IconButton label="Zoom in" onClick={() => setView(zoomAt(viewRef.current, sizeRef.current.width / 2, sizeRef.current.height / 2, 1.4))}>
            <Plus className="size-4" />
          </IconButton>
          <IconButton label="Show everything" onClick={fit}>
            <Maximize2 className="size-4" />
          </IconButton>
          {here !== null && (
            <IconButton
              label="You are here"
              onClick={() => {
                const p = points.find((q) => q.id === here);
                if (p) flyTo(p.x, p.y, 3);
              }}
            >
              <Crosshair className="size-4" />
            </IconButton>
          )}
        </div>
      </div>

      <RegionList
        layout={layout}
        onGo={(r) => flyTo(r.x, r.y, Math.max(1.5, Math.min(POSTER_K - 0.5, 300 / (40 + Math.sqrt(r.size) * 9))))}
      />

      <canvas
        ref={minimapRef}
        onClick={onMinimap}
        aria-label="Overview: click to go there"
        style={{ width: MINIMAP, height: MINIMAP }}
        className="absolute bottom-3 right-3 hidden cursor-pointer rounded-lg border border-border bg-background/70 backdrop-blur-md md:block"
      />

      {hovered && <HoverCard key={hovered.point.id} point={hovered.point} sx={hovered.sx} sy={hovered.sy} preview={hoverPreview && !discreet} />}
    </div>
  );
}

function IconButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="flex size-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
    >
      {children}
    </button>
  );
}

/** A scene under the pointer: poster (a silent preview after a moment), title, length. */
function HoverCard({ point, sx, sy, preview }: { point: MapPoint; sx: number; sy: number; preview: boolean }) {
  const [playing, setPlaying] = useState(false);
  // Keyed by the scene, so a new one starts still.
  useEffect(() => {
    if (!preview) return;
    const timer = setTimeout(() => setPlaying(true), 450);
    return () => clearTimeout(timer);
  }, [point.id, preview]);
  return (
    <div
      className="pointer-events-none absolute z-20 w-60 overflow-hidden rounded-lg border border-border bg-popover/95 shadow-2xl backdrop-blur-md"
      style={{ left: Math.max(8, sx + 16), top: Math.max(8, sy + 16) }}
    >
      <div className="relative aspect-video bg-secondary">
        <img src={thumbnailUrl({ id: point.id, thumbnailFile: point.thumbnailFile })} alt="" className="sensitive size-full object-cover" />
        {playing && <PreviewClip itemId={point.id} />}
        {point.watched && (
          <span className="absolute left-2 top-2 flex items-center gap-1 rounded-full bg-black/70 px-2 py-0.5 text-[10px] font-medium text-white">
            <Check className="size-3" /> Watched
          </span>
        )}
      </div>
      <div className="space-y-0.5 p-2.5">
        <p className="sensitive line-clamp-2 text-sm font-semibold leading-snug">{point.title}</p>
        <p className="text-xs text-muted-foreground">{formatDuration(point.durationSeconds)}</p>
      </div>
    </div>
  );
}

/** The regions as a list: go to one, and (for the owner) rename it. */
function RegionList({ layout, onGo }: { layout: MapLayout; onGo: (region: MapLayout["regions"][number]) => void }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<{ id: number; name: string } | null>(null);
  const rename = useMutation({
    mutationFn: ({ id, name }: { id: number; name: string | null }) => renameRegion(id, name),
    onSuccess: () => {
      setEditing(null);
      void queryClient.invalidateQueries({ queryKey: qk.map.layout });
    },
  });
  const regions = [...layout.regions].sort((a, b) => b.size - a.size);
  return (
    <div className="absolute bottom-3 left-3 z-10 max-h-[60%] w-64 max-w-[calc(100%-1.5rem)] overflow-hidden rounded-xl border border-border bg-background/85 backdrop-blur-md">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between px-3 py-2 text-xs font-semibold uppercase tracking-[0.2em] text-muted-foreground hover:text-foreground"
      >
        Regions · {regions.length}
        <span aria-hidden>{open ? "–" : "+"}</span>
      </button>
      {open && (
        <ul className="max-h-80 overflow-y-auto pb-1">
          {regions.map((r) => (
            <li key={r.id} className="group flex items-center gap-2 px-3 py-1.5 text-sm">
              <span className="size-2.5 shrink-0 rounded-full" style={{ background: `hsl(${regionHue(r.id)}, 85%, 60%)` }} />
              {editing?.id === r.id ? (
                <form
                  className="flex min-w-0 flex-1 items-center gap-1"
                  onSubmit={(event) => {
                    event.preventDefault();
                    rename.mutate({ id: r.id, name: editing.name.trim() || null });
                  }}
                >
                  <input
                    autoFocus
                    value={editing.name}
                    maxLength={40}
                    onChange={(event) => setEditing({ id: r.id, name: event.target.value })}
                    onKeyDown={(event) => event.key === "Escape" && setEditing(null)}
                    aria-label={`New name for ${r.name}`}
                    className="min-w-0 flex-1 rounded bg-foreground/10 px-2 py-1 text-sm outline-none"
                  />
                  <button type="submit" aria-label="Save name" className="rounded p-1 hover:bg-accent">
                    <Check className="size-3.5" />
                  </button>
                </form>
              ) : (
                <>
                  <button type="button" onClick={() => onGo(r)} className="sensitive min-w-0 flex-1 truncate text-left hover:underline">
                    {r.name}
                  </button>
                  <span className="text-xs tabular-nums text-muted-foreground">{r.size}</span>
                  {layout.canEdit && (
                    <button
                      type="button"
                      aria-label={`Rename ${r.name}`}
                      onClick={() => setEditing({ id: r.id, name: r.name })}
                      className="rounded p-1 text-muted-foreground opacity-0 transition hover:bg-accent hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100"
                    >
                      <Pencil className="size-3" />
                    </button>
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
