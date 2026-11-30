// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0


export type MediaKind = "video" | "photo";

const VIDEO_MIME_TYPES: Record<string, string> = {
  mp4: "video/mp4",
  mkv: "video/x-matroska",
  avi: "video/x-msvideo",
  mov: "video/quicktime",
  webm: "video/webm",
  m4v: "video/x-m4v",
  // F4V is ISO-BMFF — the same container as MP4, just Adobe's extension for
  // it (ffprobe reports its format as "mov,mp4,m4a,3gp,3g2,mj2"). Serving it
  // as video/mp4 rather than its own type is deliberate: browsers decode it
  // with the MP4 demuxer, but some refuse on an unrecognised MIME type.
  f4v: "video/mp4",
  // WMV is ASF, typically holding VC-1 video and WMA audio — none of which
  // any current browser can decode. Scanning, metadata, poster frames and
  // preview clips all work regardless (ffmpeg decodes it fine, and previews
  // are re-encoded to H.264), so these files are worth cataloguing; the
  // codec allow-list in media/compatibility.ts identifies files that need
  // on-demand transcoding rather than direct browser playback.
  wmv: "video/x-ms-wmv",
};

const PHOTO_MIME_TYPES: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  heic: "image/heic",
};

function extname(filePath: string): string | null {
  const base = filePath.split("/").pop() ?? filePath;
  const dot = base.lastIndexOf(".");
  if (dot <= 0) return null;
  return base.slice(dot + 1).toLowerCase();
}

export function classifyByExtension(filePath: string): MediaKind | null {
  const ext = extname(filePath);
  if (!ext) return null;
  if (ext in VIDEO_MIME_TYPES) return "video";
  if (ext in PHOTO_MIME_TYPES) return "photo";
  return null;
}

export function mimeTypeFor(filePath: string): string {
  const ext = extname(filePath);
  if (!ext) return "application/octet-stream";
  return VIDEO_MIME_TYPES[ext] ?? PHOTO_MIME_TYPES[ext] ?? "application/octet-stream";
}

// Release-name noise: where the picture quality and encoding start, the
// title is over. Matched as whole words, case-insensitively.
const RELEASE_NOISE =
  /^(xxx|\d{3,4}p|[248]k|uhd|fhd|hd|sd|x26[45]|h\.?26[45]|hevc|avc|web(-?dl|rip)?|hdrip|bluray|10bit|\d{2,3}fps|mp4|split[- ]?scenes?)$/i;

/**
 * A starting title for a new file: its name, tidied up, for the Inbox's
 * StashDB search to begin from. Nothing else is read from it — performers,
 * studio and date come from that lookup or from you.
 *
 * Dots and underscores read as spaces, a `[site.com]` tag is dropped, and
 * everything from the first quality or encoding word on ("XXX 1080p MP4-GROUP")
 * is cut. A name that would be left empty keeps its plain form.
 */
export function titleFromFilename(filePath: string): string {
  const base = filePath.split("/").pop() ?? filePath;
  const plain = base.replace(/\.[^./]+$/, "");
  const words = plain
    .replace(/\[[^\]]*\]/g, " ")
    .split(/[\s._]+|-+(?=\s|$)|(?<=\s)-+/)
    .map((word) => word.trim())
    .filter(Boolean);
  const cut = words.findIndex((word, index) => index > 0 && RELEASE_NOISE.test(word.split("-")[0]));
  const kept = (cut === -1 ? words : words.slice(0, cut)).join(" ").trim();
  return kept || plain.replace(/[_-]+/g, " ").trim();
}
