// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { thumbnailUrl } from "@/lib/mediaItemApi";
import {
  POSTER_K,
  regionHue,
  toScreen,
  visibleBounds,
  type MapPoint,
  type MapRegion,
  type View,
} from "./mapView";

export type Lens = "regions" | "taste" | "unexplored";

export type Scene = {
  view: View;
  width: number;
  height: number;
  points: MapPoint[];
  regions: MapRegion[];
  lens: Lens;
  /** Lit by a search for a muse, tag or studio; everything else dims. */
  highlight: Set<number> | null;
  hoveredId: number | null;
  /** "You are here": the last video watched, ringed. */
  hereId: number | null;
  discreet: boolean;
  light: boolean;
  /** Asks for another frame once a poster has loaded. */
  onImage: () => void;
};

/** Poster width on screen at the most, however far in you zoom. */
const POSTER_MAX = 220;
/** Posters drawn in one frame at most; the rest stay dots until you zoom closer. */
const POSTERS_MAX = 360;
const IMAGE_CACHE_MAX = 600;

const images = new Map<string, HTMLImageElement>();

function poster(point: MapPoint, onLoad: () => void): HTMLImageElement | null {
  const url = thumbnailUrl({ id: point.id, thumbnailFile: point.thumbnailFile }, "small");
  const held = images.get(url);
  if (held) return held.complete && held.naturalWidth > 0 ? held : null;
  if (images.size >= IMAGE_CACHE_MAX) images.delete(images.keys().next().value!);
  const img = new Image();
  img.decoding = "async";
  img.onload = onLoad;
  img.src = url;
  images.set(url, img);
  return null;
}

/** How brightly a point shows under the current lens and highlight, 0–1. */
export function pointAlpha(point: MapPoint, scene: Pick<Scene, "lens" | "highlight">, region: MapRegion | undefined): number {
  if (scene.highlight) return scene.highlight.has(point.id) ? 1 : 0.08;
  if (scene.lens === "taste") return point.taste === null ? 0.35 : 0.15 + 0.85 * point.taste ** 1.5;
  if (scene.lens === "unexplored") {
    const quiet = (region?.watchedShare ?? 0) < 0.25;
    return !point.watched && quiet ? 1 : 0.1;
  }
  return point.watched ? 0.55 : 0.9;
}

export function drawMap(ctx: CanvasRenderingContext2D, scene: Scene): void {
  const { view, width, height, points, regions } = scene;
  ctx.clearRect(0, 0, width, height);
  const regionById = new Map(regions.map((r) => [r.id, r]));
  const posters = view.k >= POSTER_K;

  // Glows under each region: its colour, warmer where your taste is.
  ctx.save();
  ctx.globalCompositeOperation = scene.light ? "source-over" : "lighter";
  for (const r of regions) {
    const [sx, sy] = toScreen(view, r.x, r.y);
    const radius = (40 + Math.sqrt(r.size) * 9) * view.k;
    if (sx + radius < 0 || sy + radius < 0 || sx - radius > width || sy - radius > height) continue;
    let strength = 0.12;
    if (scene.lens === "taste" && r.taste !== null) strength = 0.04 + 0.32 * r.taste ** 2;
    if (scene.lens === "unexplored") strength = r.watchedShare < 0.25 ? 0.22 : 0.03;
    if (scene.highlight) strength *= 0.4;
    const hue = regionHue(r.id);
    const glow = ctx.createRadialGradient(sx, sy, 0, sx, sy, radius);
    glow.addColorStop(0, `hsla(${hue}, 85%, 58%, ${strength})`);
    glow.addColorStop(1, `hsla(${hue}, 85%, 58%, 0)`);
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(sx, sy, radius, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  const { x0, y0, x1, y1 } = visibleBounds(view, width, height, posters ? 120 : 20);
  const onScreen = points.filter((p) => p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1);

  if (!posters) {
    const r = Math.min(6, Math.max(1.6, 1.2 + Math.sqrt(view.k) * 1.3));
    ctx.save();
    ctx.globalCompositeOperation = scene.light ? "source-over" : "lighter";
    for (const p of onScreen) {
      const [sx, sy] = toScreen(view, p.x, p.y);
      const alpha = pointAlpha(p, scene, regionById.get(p.region));
      ctx.fillStyle = `hsla(${regionHue(p.region)}, 90%, ${scene.light ? 42 : 66}%, ${alpha})`;
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  } else {
    const w = Math.min(POSTER_MAX, 9 * view.k);
    const h = (w * 9) / 16;
    // Brightest on top, so what the lens favours is never buried.
    const order = onScreen
      .map((p) => ({ p, a: pointAlpha(p, scene, regionById.get(p.region)) }))
      .sort((a, b) => a.a - b.a);
    const drawn = order.slice(-POSTERS_MAX);
    for (const { p, a } of order.slice(0, Math.max(0, order.length - POSTERS_MAX))) {
      const [sx, sy] = toScreen(view, p.x, p.y);
      ctx.fillStyle = `hsla(${regionHue(p.region)}, 90%, 60%, ${a * 0.6})`;
      ctx.fillRect(sx - 2, sy - 2, 4, 4);
    }
    for (const { p, a } of drawn) {
      const [sx, sy] = toScreen(view, p.x, p.y);
      const x = sx - w / 2;
      const y = sy - h / 2;
      ctx.save();
      ctx.globalAlpha = Math.max(0.12, a);
      ctx.fillStyle = scene.light ? "#e7e2e8" : "#1c1820";
      ctx.fillRect(x, y, w, h);
      const img = poster(p, scene.onImage);
      if (img) {
        if (scene.discreet) ctx.filter = `blur(${Math.max(4, w / 18)}px)`;
        // Cover the frame, cropping the longer side.
        const ratio = img.naturalWidth / img.naturalHeight;
        const [cw, ch] = ratio > 16 / 9 ? [img.naturalHeight * (16 / 9), img.naturalHeight] : [img.naturalWidth, img.naturalWidth / (16 / 9)];
        ctx.drawImage(img, (img.naturalWidth - cw) / 2, (img.naturalHeight - ch) / 2, cw, ch, x, y, w, h);
        ctx.filter = "none";
      }
      ctx.strokeStyle = `hsla(${regionHue(p.region)}, 90%, 62%, ${p.id === scene.hoveredId ? 1 : 0.55})`;
      ctx.lineWidth = p.id === scene.hoveredId ? 2 : 1;
      ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
      ctx.restore();
    }
  }

  // The hovered point and "you are here".
  for (const id of [scene.hereId, scene.hoveredId]) {
    if (id === null) continue;
    const p = points.find((q) => q.id === id);
    if (!p) continue;
    const [sx, sy] = toScreen(view, p.x, p.y);
    const ringR = posters ? Math.min(POSTER_MAX, 9 * view.k) * 0.62 : 9;
    ctx.save();
    ctx.strokeStyle = id === scene.hereId ? "rgba(255,255,255,0.9)" : `hsla(${regionHue(p.region)}, 95%, 70%, 1)`;
    ctx.lineWidth = id === scene.hereId ? 2 : 1.5;
    ctx.setLineDash(id === scene.hereId ? [4, 4] : []);
    ctx.beginPath();
    ctx.arc(sx, sy, ringR, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // Region names, while far enough out to read the map by them.
  if (view.k < POSTER_K * 0.8) {
    ctx.save();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const r of regions) {
      const [sx, sy] = toScreen(view, r.x, r.y);
      if (sx < -100 || sy < -40 || sx > width + 100 || sy > height + 40) continue;
      const size = Math.round(Math.min(18, 11 + Math.sqrt(r.size) * 0.6));
      ctx.font = `600 ${size}px ui-sans-serif, system-ui, -apple-system, sans-serif`;
      ctx.shadowColor = scene.light ? "rgba(255,255,255,0.9)" : "rgba(0,0,0,0.9)";
      ctx.shadowBlur = 8;
      ctx.fillStyle = scene.light ? "rgba(20,16,24,0.92)" : "rgba(255,255,255,0.92)";
      ctx.fillText(r.name, sx, sy - 2);
      ctx.font = `500 ${Math.max(10, size - 5)}px ui-sans-serif, system-ui, -apple-system, sans-serif`;
      ctx.fillStyle = scene.light ? "rgba(20,16,24,0.55)" : "rgba(255,255,255,0.55)";
      ctx.fillText(`${r.size} ${r.size === 1 ? "scene" : "scenes"}`, sx, sy + size - 2);
    }
    ctx.restore();
  }
}

/** The whole map small, with a box for what's on screen. */
export function drawMinimap(
  ctx: CanvasRenderingContext2D,
  size: number,
  points: MapPoint[],
  view: View,
  width: number,
  height: number,
  light: boolean,
): void {
  ctx.clearRect(0, 0, size, size);
  const s = size / 1000;
  for (const p of points) {
    ctx.fillStyle = `hsla(${regionHue(p.region)}, 85%, ${light ? 45 : 62}%, 0.8)`;
    ctx.fillRect(p.x * s - 0.75, p.y * s - 0.75, 1.5, 1.5);
  }
  const { x0, y0, x1, y1 } = visibleBounds(view, width, height, 0);
  ctx.strokeStyle = light ? "rgba(0,0,0,0.6)" : "rgba(255,255,255,0.8)";
  ctx.lineWidth = 1;
  ctx.strokeRect(x0 * s, y0 * s, (x1 - x0) * s, (y1 - y0) * s);
}
