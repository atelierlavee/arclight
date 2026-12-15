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
 * so nothing here touches the disk itself.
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
  bytes: number;
  watched: number;
  folders: DiskFolder[];
};

export type DiskRoot = DiskFolder & { id: number; fullPath: string };

type FileRow = {
  rootId: number;
  rootPath: string;
  path: string;
  sizeBytes: number;
  watched: boolean;
};

function emptyFolder(name: string, path: string): DiskFolder {
  return { name, path, files: 0, bytes: 0, watched: 0, folders: [] };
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
export function buildTree(roots: { id: number; path: string }[], files: FileRow[]): DiskRoot[] {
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
      folder.files += 1;
      folder.bytes += Number(file.sizeBytes);
      if (file.watched) folder.watched += 1;
    }
  }
  const result = [...out.values()];
  result.forEach(sortTree);
  return result;
}

export async function diskRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/disk/tree", async (request) => {
    const profile = profileId(request);
    const roots = await db.execute<{ id: number; path: string }>(
      sql`select id, path from library_roots order by id`,
    );
    const files = await db.execute<FileRow>(sql`
      select mf.root_id as "rootId", lr.path as "rootPath", mf.path, mf.size_bytes as "sizeBytes",
        (ps.completed_at is not null) as watched
      from media_files mf
      join library_roots lr on lr.id = mf.root_id
      join media_items mi on mi.id = mf.media_item_id
      left join playback_states ps on ps.media_item_id = mi.id and ps.profile_id = ${profile}
      where ${visibleItemsSql("mi", profile)}
    `);
    return {
      roots: buildTree(
        roots.rows.map((r) => ({ id: Number(r.id), path: r.path })),
        files.rows.map((f) => ({ ...f, rootId: Number(f.rootId) })),
      ),
    };
  });

  /** The videos sitting directly in one folder — not in the folders under it. */
  app.get<{ Querystring: { root?: string; path?: string } }>("/api/disk/files", async (request, reply) => {
    const profile = profileId(request);
    const rootId = Number(request.query.root);
    const rel = (request.query.path ?? "").replace(/^\/+|\/+$/g, "");
    if (!Number.isInteger(rootId) || rootId < 1 || rel.length > 4000 || rel.split("/").includes("..")) {
      reply.code(400);
      return { error: "root must be a scan folder id and path a folder inside it" };
    }
    const [root] = (await db.execute<{ path: string }>(sql`select path from library_roots where id = ${rootId}`)).rows;
    if (!root) {
      reply.code(404);
      return { error: "No such scan folder" };
    }
    const base = root.path.endsWith("/") ? root.path : `${root.path}/`;
    const prefix = rel ? `${base}${rel}/` : base;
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
    }>(sql`
      select mi.id, mi.title, mf.path, mf.size_bytes as "sizeBytes",
        mi.duration_seconds as "durationSeconds", mi.thumbnail_file as "thumbnailFile",
        mf.mtime as "modifiedAt", (ps.completed_at is not null) as watched,
        ps.position_seconds as "positionSeconds"
      from media_files mf
      join media_items mi on mi.id = mf.media_item_id
      left join playback_states ps on ps.media_item_id = mi.id and ps.profile_id = ${profile}
      where mf.root_id = ${rootId}
        and starts_with(mf.path, ${prefix})
        and strpos(substr(mf.path, ${prefix.length + 1}), '/') = 0
        and ${visibleItemsSql("mi", profile)}
    `);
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
      }))
      .sort(byName);
    return { root: rootId, path: rel, files };
  });
}
