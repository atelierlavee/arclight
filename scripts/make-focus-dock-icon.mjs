// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

// Renders the Mac app's Focus Dock icon: the one the Dock shows while the
// focus timer (or anything else wearing the disguise) is on screen, instead
// of Arc Light's (desktop/src/main.ts, syncDockIcon).
//
//   node scripts/make-focus-dock-icon.mjs
//
// Drawn on the same grid as desktop/build/icon.png (a rounded square inset on
// a 1024 canvas, with a soft shadow) so the two swap without the Dock tile
// changing size. The output is committed.
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "desktop/build/focusDock.png");

// The Focus icon itself, as the tab and the timer page show it
// (FOCUS.icon in apps/web src/lib/disguise.ts, and apps/web public/focus.svg),
// on a 32-unit grid: a timer face with a session most of the way round.
const GLYPH =
  '<circle cx="16" cy="17" r="12" fill="#fff1f2"/>' +
  '<path d="M16 5a12 12 0 1 1-10.4 18" fill="none" stroke="#f43f5e" stroke-width="3.5" stroke-linecap="round"/>' +
  '<path d="M16 11v6l4 2.5" fill="none" stroke="#881337" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>' +
  '<rect x="13" y="1.5" width="6" height="3" rx="1.5" fill="#881337"/>';

// The glyph fills about two thirds of the tile, centred.
const size = 560;
const scale = size / 32;
const offset = (1024 - size) / 2;

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <defs>
    <radialGradient id="glow" cx="0.5" cy="0.52" r="0.5">
      <stop offset="0" stop-color="#f43f5e" stop-opacity="0.16"/>
      <stop offset="1" stop-color="#f43f5e" stop-opacity="0"/>
    </radialGradient>
    <filter id="shadow" x="-20%" y="-20%" width="140%" height="140%">
      <feDropShadow dx="0" dy="14" stdDeviation="22" flood-color="#000" flood-opacity="0.35"/>
    </filter>
  </defs>
  <rect x="100" y="100" width="824" height="824" rx="185" fill="#131315" filter="url(#shadow)"/>
  <rect x="100" y="100" width="824" height="824" rx="185" fill="url(#glow)"/>
  <rect x="101.5" y="101.5" width="821" height="821" rx="184" fill="none" stroke="#ffffff" stroke-opacity="0.08" stroke-width="3"/>
  <g transform="translate(${offset} ${offset}) scale(${scale})">${GLYPH}</g>
</svg>`;

await sharp(Buffer.from(svg)).png().toFile(out);
console.log(`wrote ${path.relative(root, out)}`);
