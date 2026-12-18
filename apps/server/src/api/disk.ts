// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../db/client.js";
import { profileId } from "../auth/profileContext.js";
import { visibleItemsSql } from "../library/visibility.js";

/**
 * The library as it sits on disk: every scan folder, the folders under it,
 * and the videos in each — read from the paths the scanner already stored,
 * so nothing here touches the disk itself. Videos and photos are counted
 * apart, since a folder of 4,000 stills is not 4,000 videos, and the size
 * is everything on disk.
 *
 * Only what the library shows is counted: a vault item, a missing file or a
 * video still in the inbox doesn't appear, and a folder holding nothing else
 * isn't listed. Owner only, like the scan folders in Settings — a folder
 * layout says as much about a library as its titles do.
 */

export type DiskFolder = {
  name: string;
  /** Relative to the scan folder, "/"-separated; "" for the scan folder itself. */
  path: string;
  /** Videos in this folder and every folder under it. */
  files: number;
  /** Photos, likewise. */
  photos: number;
  /** Everything on disk under it, videos and photos both. */
  bytes: number;
  /** The part of `bytes` that is photos. */
  photoBytes: number;
  /** Videos you've finished. */
  watched: number;
  /**
   * A picture for it: a video picked at random from anywhere under it (a
   * photo when it holds no video), fresh on every request.
   */
  cover: { id: number; thumbnailFile: string | null } | null;
  /** The same, from only the files sitting directly in it: the face of its "Loose files". */
  looseCover: { id: number; thumbnailFile: string | null } | null;
  /** A few more videos from under it, at random, to flick through on hover. */
  previews: { id: number; thumbnailFile: string | null }[];
  /** Videos under it added recently (see `newSince`). */
  newFiles: number;
  /** When the newest video under it was added, or null. */
  addedAt: string | null;
  /** Videos under it whose contents match another video somewhere in the library. */
  duplicates: number;
  folders: DiskFolder[];
};

export type DiskRoot = DiskFolder & { id: number; fullPath: string };

type FileRow = {
  rootId: number;
  rootPath: string;
  path: string;
  sizeBytes: number;
  watched: boolean;
  isVideo: boolean;
  itemId: number;
  thumbnailFile: string | null;
  /** A hash of the file's contents, once the scanner has read it. */
  contentHash?: string | null;
  /** When the scanner first saw the file. */
  createdAt?: string | Date;
};

/** How many pictures a folder offers to flick through on hover. */
const PREVIEWS = 4;

function emptyFolder(name: string, path: string): DiskFolder {
  return {
    name,
    path,
    files: 0,
    photos: 0,
    bytes: 0,
    photoBytes: 0,
    watched: 0,
    cover: null,
    looseCover: null,
    previews: [],
    newFiles: 0,
    addedAt: null,
    duplicates: 0,
    folders: [],
  };
}

/** Folders sort by name, numbers in order ("Part 2" before "Part 10"). */
const byName = (a: { name: string }, b: { name: string }) =>
  a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });

function sortTree(folder: DiskFolder): void {
  folder.folders.sort(byName);
  folder.folders.forEach(sortTree);
}

/** Where a file sits under its scan folder: its folders, without the file name. */
export function folderSegments(rootPath: string, filePath: string): string[] | null {
  const prefix = rootPath.endsWith("/") ? rootPath : `${rootPath}/`;
  if (!filePath.startsWith(prefix)) return null;
  const parts = filePath.slice(prefix.length).split("/").filter(Boolean);
  parts.pop();
  return parts;
}

/** Builds each scan folder's tree from its files, with totals rolled up. */
export function buildTree(
  roots: { id: number; path: string }[],
  files: FileRow[],
  random: () => number = Math.random,
  /** Videos the scanner first saw at or after this time (ms) count as new. */
  newSince: number | null = null,
): DiskRoot[] {
  // Contents shared by more than one video, wherever they are: the same test
  // the library's duplicates list uses.
  const hashCounts = new Map<string, number>();
  for (const file of files) {
    if (!file.isVideo || !file.contentHash) continue;
    hashCounts.set(file.contentHash, (hashCounts.get(file.contentHash) ?? 0) + 1);
  }
  // Covers are picked by reservoir sampling: the nth candidate replaces the
  // current pick with chance 1/n, so every file is equally likely without
  // gathering them first. Videos come first in the rows, so once a folder has
  // seen a video, photos no longer count.
  const seen = new Map<DiskFolder, { all: [number, number]; loose: [number, number]; previews: number }>();
  const offer = (folder: DiskFolder, file: FileRow, loose: boolean) => {
    let tally = seen.get(folder);
    if (!tally) seen.set(folder, (tally = { all: [0, 0], loose: [0, 0], previews: 0 }));
    const counts = loose ? tally.loose : tally.all;
    const kind = file.isVideo ? 0 : 1;
    if (kind === 1 && counts[0] > 0) return;
    counts[kind] += 1;
    if (random() * counts[kind] >= 1) return;
    const pick = { id: file.itemId, thumbnailFile: file.thumbnailFile };
    if (loose) folder.looseCover = pick;
    else folder.cover = pick;
  };
  // The same sampling, keeping several: the nth video takes a random place
  // among the kept with chance k/n.
  const offerPreview = (folder: DiskFolder, file: FileRow) => {
    const tally = seen.get(folder);
    if (!tally || !file.isVideo) return;
    tally.previews += 1;
    const pick = { id: file.itemId, thumbnailFile: file.thumbnailFile };
    if (folder.previews.length < PREVIEWS) folder.previews.push(pick);
    else {
      const slot = Math.floor(random() * tally.previews);
      if (slot < PREVIEWS) folder.previews[slot] = pick;
    }
  };
  const out = new Map<number, DiskRoot>();
  for (const root of roots) {
    const name = root.path.split("/").filter(Boolean).pop() ?? root.path;
    out.set(root.id, { ...emptyFolder(name, ""), id: root.id, fullPath: root.path });
  }
  // One lookup per folder rather than a scan of its siblings per file.
  const index = new Map<string, DiskFolder>();
  for (const file of files) {
    const root = out.get(file.rootId);
    if (!root) continue;
    const segments = folderSegments(root.fullPath, file.path);
    if (!segments) continue;
    const chain: DiskFolder[] = [root];
    let parent: DiskFolder = root;
    let rel = "";
    for (const segment of segments) {
      rel = rel ? `${rel}/${segment}` : segment;
      const key = `${root.id}:${rel}`;
      let child = index.get(key);
      if (!child) {
        child = emptyFolder(segment, rel);
        parent.folders.push(child);
        index.set(key, child);
      }
      chain.push(child);
      parent = child;
    }
    for (const folder of chain) {
      if (file.isVideo) folder.files += 1;
      else {
        folder.photos += 1;
        folder.photoBytes += Number(file.sizeBytes);
      }
      folder.bytes += Number(file.sizeBytes);
      if (file.isVideo && file.watched) folder.watched += 1;
      offer(folder, file, false);
      offerPreview(folder, file);
      if (file.isVideo) {
        const added = file.createdAt ? new Date(file.createdAt).getTime() : NaN;
        if (!Number.isNaN(added)) {
          if (newSince !== null && added >= newSince) folder.newFiles += 1;
          if (!folder.addedAt || added > Date.parse(folder.addedAt)) folder.addedAt = new Date(added).toISOString();
        }
        if (file.contentHash && (hashCounts.get(file.contentHash) ?? 0) > 1) folder.duplicates += 1;
      }
    }
    offer(chain[chain.length - 1], file, true);
  }
  const result = [...out.values()];
  result.forEach(sortTree);
  return result;
}

/** How long a video counts as new. */
const NEW_FOR_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Since when a video counts as new: the last week, but never the library's
 * first import — everything arrives at once then, and "all new" says nothing.
 * Null when that leaves no window at all.
 */
export function newSince(createdAt: (string | Date | undefined)[], now = Date.now()): number | null {
  let first = Infinity;
  for (const at of createdAt) {
    const t = at ? new Date(at).getTime() : NaN;
    if (t < first) first = t;
  }
  if (first === Infinity) return null;
  const since = Math.max(now - NEW_FOR_MS, first + 24 * 60 * 60 * 1000);
  return since > now ? null : since;
}

/** Lowercase words only, padded, so names can be found inside file names whatever their separators. */
const words = (text: string) =>
  ` ${text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()} `;

/**
 * Where a video sitting loose at the top of a scan folder probably belongs:
 * a folder there, or a performer, whose name is in its file name. Folders
 * first (they're where it would go), then the longest name, so "Mia Malkova"
 * beats "Mia".
 */
export function suggestFolder(
  file: string,
  folders: string[],
  performers: string[],
): { name: string; exists: boolean } | null {
  const stem = words(file.replace(/\.[^.]+$/, ""));
  const match = (names: string[]) =>
    names
      .filter((name) => words(name).trim().length >= 3 && stem.includes(words(name)))
      .sort((a, b) => b.length - a.length)[0];
  const folder = match(folders);
  if (folder) return { name: folder, exists: true };
  const performer = match(performers);
  return performer ? { name: performer, exists: false } : null;
}

/** Reads `root` and `path` from a query, or says why it can't. */
async function folderPrefix(query: {
  root?: string;
  path?: string;
}): Promise<{ rootId: number; rel: string; prefix: string; base: string } | { code: number; error: string }> {
  const rootId = Number(query.root);
  const rel = (query.path ?? "").replace(/^\/+|\/+$/g, "");
  if (!Number.isInteger(rootId) || rootId < 1 || rel.length > 4000 || rel.split("/").includes("..")) {
    return { code: 400, error: "root must be a scan folder id and path a folder inside it" };
  }
  const [root] = (await db.execute<{ path: string }>(sql`select path from library_roots where id = ${rootId}`)).rows;
  if (!root) return { code: 404, error: "No such scan folder" };
  const base = root.path.endsWith("/") ? root.path : `${root.path}/`;
  return { rootId, rel, base, prefix: rel ? `${base}${rel}/` : base };
}

export async function diskRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/disk/tree", async (request) => {
    const profile = profileId(request);
    const roots = await db.execute<{ id: number; path: string }>(sql`select id, path from library_roots order by id`);
    const files = await db.execute<FileRow>(sql`
      select mf.root_id as "rootId", lr.path as "rootPath", mf.path, mf.size_bytes as "sizeBytes",
        (ps.completed_at is not null) as watched, (mit.name = 'video') as "isVideo",
        mi.id as "itemId", mi.thumbnail_file as "thumbnailFile", mf.created_at as "createdAt",
        mf.content_hash as "contentHash"
      from media_files mf
      join library_roots lr on lr.id = mf.root_id
      join media_items mi on mi.id = mf.media_item_id
      join media_item_types mit on mit.id = mi.item_type_id
      left join playback_states ps on ps.media_item_id = mi.id and ps.profile_id = ${profile}
      where ${visibleItemsSql("mi", profile)}
      order by (mit.name = 'video') desc, mf.path
    `);
    return {
      roots: buildTree(
        roots.rows.map((r) => ({ id: Number(r.id), path: r.path })),
        files.rows.map((f) => ({ ...f, rootId: Number(f.rootId), itemId: Number(f.itemId) })),
        Math.random,
        newSince(files.rows.map((f) => f.createdAt)),
      ),
    };
  });

  /**
   * Every video in a folder and the folders under it, in path order: for
   * playing a folder through, shuffling it, or picking up where you left off.
   */
  app.get<{ Querystring: { root?: string; path?: string } }>("/api/disk/videos", async (request, reply) => {
    const profile = profileId(request);
    const where = await folderPrefix(request.query);
    if ("error" in where) {
      reply.code(where.code);
      return { error: where.error };
    }
    const rows = await db.execute<{
      id: number;
      title: string;
      thumbnailFile: string | null;
      durationSeconds: number | null;
      watched: boolean;
      positionSeconds: number | null;
    }>(sql`
      select mi.id, mi.title, mi.thumbnail_file as "thumbnailFile", mi.duration_seconds as "durationSeconds",
        (ps.completed_at is not null) as watched, ps.position_seconds as "positionSeconds"
      from media_files mf
      join media_items mi on mi.id = mf.media_item_id
      join media_item_types mit on mit.id = mi.item_type_id and mit.name = 'video'
      left join playback_states ps on ps.media_item_id = mi.id and ps.profile_id = ${profile}
      where mf.root_id = ${where.rootId}
        and starts_with(mf.path, ${where.prefix})
        and ${visibleItemsSql("mi", profile)}
      order by mf.path
    `);
    return {
      videos: rows.rows.map((r) => ({ ...r, id: Number(r.id), positionSeconds: r.positionSeconds ?? 0 })),
    };
  });

  /**
   * The videos sitting directly in one folder (not in the folders under it),
   * and a glimpse of its photos, with the album they make if there is one.
   */
  app.get<{ Querystring: { root?: string; path?: string } }>("/api/disk/files", async (request, reply) => {
    const profile = profileId(request);
    const where = await folderPrefix(request.query);
    if ("error" in where) {
      reply.code(where.code);
      return { error: where.error };
    }
    const { rootId, rel, base, prefix } = where;
    // starts_with, not LIKE: a folder called "100%" is not a wildcard. The
    // position check keeps it to files directly inside, not in subfolders.
    const rows = await db.execute<{
      id: number;
      title: string;
      path: string;
      sizeBytes: number;
      durationSeconds: number | null;
      thumbnailFile: string | null;
      modifiedAt: string;
      watched: boolean;
      positionSeconds: number | null;
      addedAt: string;
      elsewhere: string[] | null;
    }>(sql`
      select mi.id, mi.title, mf.path, mf.size_bytes as "sizeBytes",
        mi.duration_seconds as "durationSeconds", mi.thumbnail_file as "thumbnailFile",
        mf.mtime as "modifiedAt", (ps.completed_at is not null) as watched,
        ps.position_seconds as "positionSeconds", mf.created_at as "addedAt",
        -- Other videos with the same file name, anywhere: likely the same video twice.
        (select array_agg(other.path order by other.path) from (
          select mf2.path
          from media_files mf2
          join media_items mi2 on mi2.id = mf2.media_item_id
          join media_item_types mit2 on mit2.id = mi2.item_type_id and mit2.name = 'video'
          where mf2.id <> mf.id
            and lower(regexp_replace(mf2.path, '^.*/', '')) = lower(regexp_replace(mf.path, '^.*/', ''))
            and ${visibleItemsSql("mi2", profile)}
          limit 3
        ) other) as elsewhere
      from media_files mf
      join media_items mi on mi.id = mf.media_item_id
      join media_item_types mit on mit.id = mi.item_type_id and mit.name = 'video'
      left join playback_states ps on ps.media_item_id = mi.id and ps.profile_id = ${profile}
      where mf.root_id = ${rootId}
        and starts_with(mf.path, ${prefix})
        and strpos(substr(mf.path, ${prefix.length + 1}), '/') = 0
        and ${visibleItemsSql("mi", profile)}
    `);
    const photoRows = await db.execute<{ id: number; thumbnailFile: string | null; total: number }>(sql`
      select mi.id, mi.thumbnail_file as "thumbnailFile", count(*) over ()::int as total
      from media_files mf
      join media_items mi on mi.id = mf.media_item_id
      join media_item_types mit on mit.id = mi.item_type_id and mit.name <> 'video'
      where mf.root_id = ${rootId}
        and starts_with(mf.path, ${prefix})
        and strpos(substr(mf.path, ${prefix.length + 1}), '/') = 0
        and ${visibleItemsSql("mi", profile)}
      order by mf.path
      limit 12
    `);
    // The scanner makes an album of a folder of photos, keyed by its path.
    const [album] = photoRows.rows.length
      ? (
          await db.execute<{ id: number; title: string }>(
            sql`select id, title from albums where path = ${prefix.slice(0, -1)}`,
          )
        ).rows
      : [];
    const files = rows.rows
      .map((r) => ({
        id: Number(r.id),
        name: r.path.slice(prefix.length),
        title: r.title,
        sizeBytes: Number(r.sizeBytes),
        durationSeconds: r.durationSeconds,
        thumbnailFile: r.thumbnailFile,
        modifiedAt: new Date(r.modifiedAt).toISOString(),
        watched: r.watched,
        positionSeconds: r.positionSeconds ?? 0,
        addedAt: new Date(r.addedAt).toISOString(),
        // From the top of the scan folder they're in, where it's this one.
        elsewhere: (r.elsewhere ?? []).map((path) => (path.startsWith(base) ? path.slice(base.length) : path)),
        suggestion: null as { name: string; exists: boolean } | null,
      }))
      .sort(byName);
    // Loose at the top of a scan folder: say where each probably belongs.
    if (!rel && files.length > 0) {
      const folderNames = await db.execute<{ name: string }>(sql`
        select distinct split_part(substr(mf.path, ${base.length + 1}), '/', 1) as name
        from media_files mf
        where mf.root_id = ${rootId} and strpos(substr(mf.path, ${base.length + 1}), '/') > 0
      `);
      const performerNames = await db.execute<{ name: string }>(sql`select name from performers`);
      const folders = folderNames.rows.map((r) => r.name);
      const performers = performerNames.rows.map((r) => r.name);
      for (const file of files) file.suggestion = suggestFolder(file.name, folders, performers);
    }
    return {
      root: rootId,
      path: rel,
      files,
      photos: {
        count: photoRows.rows[0] ? Number(photoRows.rows[0].total) : 0,
        sample: photoRows.rows.map((r) => ({ id: Number(r.id), thumbnailFile: r.thumbnailFile })),
        album: album ? { id: Number(album.id), title: album.title } : null,
      },
    };
  });
}
