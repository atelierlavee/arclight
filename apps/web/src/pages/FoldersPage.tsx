// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useMemo, useState } from "react";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { Check, ChevronRight, Copy, CornerLeftUp, Folder, FolderOpen, HardDrive, Search } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { OwnerOnlyPage } from "@/components/OwnerOnly";
import { useIsOwner } from "@/lib/profile";
import { thumbnailUrl } from "@/lib/mediaItemApi";
import { formatBytes } from "@/lib/statsApi";
import { cn, formatDuration } from "@/lib/utils";
import { useToast } from "@/lib/toast";
import {
  crumbs,
  extension,
  findFolder,
  parentPath,
  searchFolders,
  useDiskFiles,
  useDiskTree,
  type DiskFile,
  type DiskFolder,
  type DiskRoot,
} from "@/lib/diskApi";

const route = getRouteApi("/folders");

type FolderSort = "name" | "size" | "count";

/**
 * The library as it's laid out on the hard drive: every scan folder, the
 * folders inside it, and the videos sitting in each. Read from the paths the
 * scanner stored, so it shows what the library knows, not a live listing —
 * a file added since the last scan appears after the next one.
 */
export function FoldersPage() {
  return useIsOwner() ? <FoldersContent /> : <OwnerOnlyPage title="Folders" />;
}

function FoldersContent() {
  const search = route.useSearch();
  const navigate = useNavigate();
  const tree = useDiskTree();
  const roots = useMemo(() => tree.data?.roots ?? [], [tree.data]);

  const root = roots.find((r) => r.id === search.root) ?? roots[0] ?? null;
  const path = root && search.root === root.id ? (search.path ?? "") : "";
  const folder = root ? findFolder(root, path) : null;

  const open = (rootId: number, to: string) =>
    void navigate({ to: "/folders", search: { root: rootId, path: to || undefined } });

  // Backspace climbs a folder, as it does in a file browser.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Backspace" || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable='true']")) return;
      if (!root || !path) return;
      event.preventDefault();
      open(root.id, parentPath(path));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <AppShell title="Folders" ownHeading>
      {tree.isPending ? (
        <p className="py-24 text-center text-sm text-muted-foreground">Reading the folders…</p>
      ) : tree.isError ? (
        <p className="py-24 text-center text-sm text-muted-foreground">Couldn't load the folders.</p>
      ) : roots.length === 0 ? (
        <NoRoots />
      ) : (
        <div className="grid gap-10 lg:grid-cols-[17rem_minmax(0,1fr)] lg:gap-14">
          <TreePane roots={roots} current={root} path={path} onOpen={open} />
          <main className="min-w-0">
            {root && folder ? (
              <FolderView root={root} folder={folder} path={path} onOpen={(to) => open(root.id, to)} />
            ) : (
              <Gone onBack={() => root && open(root.id, "")} />
            )}
          </main>
        </div>
      )}
    </AppShell>
  );
}

/* ── The tree ─────────────────────────────────────────────────────────── */

function TreePane({
  roots,
  current,
  path,
  onOpen,
}: {
  roots: DiskRoot[];
  current: DiskRoot | null;
  path: string;
  onOpen: (root: number, path: string) => void;
}) {
  const [query, setQuery] = useState("");
  // Folders opened by hand; the way down to the current folder is always open.
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const onTheWay = useMemo(() => {
    const keys = new Set<string>();
    if (current) {
      keys.add(`${current.id}:`);
      for (const crumb of crumbs(path)) keys.add(`${current.id}:${crumb.path}`);
    }
    return keys;
  }, [current, path]);
  const isOpen = (key: string) => expanded.has(key) || onTheWay.has(key);
  const toggle = (key: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const matches = useMemo(
    () => roots.flatMap((root) => searchFolders(root, query).map((folder) => ({ root, folder }))),
    [roots, query],
  );

  return (
    <aside className="lg:sticky lg:top-20 lg:max-h-[calc(100vh-6rem)] lg:overflow-y-auto lg:pr-2">
      <label className="mb-4 flex items-center gap-2 border-b border-border/70 pb-2 text-sm">
        <Search className="size-4 shrink-0 text-muted-foreground" />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => event.key === "Escape" && setQuery("")}
          placeholder="Find a folder"
          className="w-full bg-transparent outline-none placeholder:text-muted-foreground"
        />
      </label>

      {query.trim() ? (
        <ul className="space-y-0.5 text-sm">
          {matches.length === 0 && <li className="py-2 text-muted-foreground">No folder by that name.</li>}
          {matches.map(({ root, folder }) => (
            <li key={`${root.id}:${folder.path}`}>
              <button
                type="button"
                onClick={() => {
                  onOpen(root.id, folder.path);
                  setQuery("");
                }}
                className="w-full rounded-md px-2 py-1.5 text-left hover:bg-accent"
              >
                <span className="sensitive block truncate font-medium">{folder.name}</span>
                <span className="sensitive block truncate text-xs text-muted-foreground">
                  {root.name}/{parentPath(folder.path) || "…"}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <ul className="text-sm">
          {roots.map((root) => (
            <TreeNode
              key={root.id}
              root={root}
              folder={root}
              depth={0}
              icon="drive"
              current={current?.id === root.id ? path : null}
              isOpen={isOpen}
              toggle={toggle}
              onOpen={onOpen}
            />
          ))}
        </ul>
      )}
    </aside>
  );
}

function TreeNode({
  root,
  folder,
  depth,
  icon,
  current,
  isOpen,
  toggle,
  onOpen,
}: {
  root: DiskRoot;
  folder: DiskFolder;
  depth: number;
  icon?: "drive";
  /** The open folder's path when it's in this scan folder, otherwise null. */
  current: string | null;
  isOpen: (key: string) => boolean;
  toggle: (key: string) => void;
  onOpen: (root: number, path: string) => void;
}) {
  const key = `${root.id}:${folder.path}`;
  const open = isOpen(key);
  const selected = current === folder.path;
  const hasChildren = folder.folders.length > 0;
  const Icon = icon === "drive" ? HardDrive : selected || open ? FolderOpen : Folder;

  return (
    <li>
      <div
        className={cn(
          "group flex items-center gap-1 rounded-md pr-2 transition-colors",
          selected ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
        )}
        style={{ paddingLeft: depth * 14 }}
      >
        <button
          type="button"
          aria-label={open ? "Collapse" : "Expand"}
          onClick={() => toggle(key)}
          className={cn("grid size-6 shrink-0 place-items-center", !hasChildren && "invisible")}
        >
          <ChevronRight className={cn("size-3.5 transition-transform", open && "rotate-90")} />
        </button>
        <button
          type="button"
          onClick={() => onOpen(root.id, folder.path)}
          className="flex min-w-0 flex-1 items-center gap-2 py-1.5 text-left"
        >
          <Icon className={cn("size-4 shrink-0", selected && "text-primary")} />
          <span className={cn("sensitive truncate", selected && "font-medium")}>{folder.name}</span>
          <span className="ml-auto shrink-0 pl-2 text-[11px] tabular-nums opacity-60">{folder.files}</span>
        </button>
      </div>
      {open && hasChildren && (
        <ul>
          {folder.folders.map((child) => (
            <TreeNode
              key={child.path}
              root={root}
              folder={child}
              depth={depth + 1}
              current={current}
              isOpen={isOpen}
              toggle={toggle}
              onOpen={onOpen}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

/* ── The open folder ──────────────────────────────────────────────────── */

function FolderView({
  root,
  folder,
  path,
  onOpen,
}: {
  root: DiskRoot;
  folder: DiskFolder;
  path: string;
  onOpen: (path: string) => void;
}) {
  const { toast } = useToast();
  const [sort, setSort] = useState<FolderSort>("name");
  const files = useDiskFiles(root.id, path);
  const fullPath = path ? `${root.fullPath.replace(/\/$/, "")}/${path}` : root.fullPath;
  const watchedShare = folder.files ? folder.watched / folder.files : 0;

  const subfolders = useMemo(() => {
    const list = [...folder.folders];
    if (sort === "size") list.sort((a, b) => b.bytes - a.bytes);
    if (sort === "count") list.sort((a, b) => b.files - a.files);
    return list;
  }, [folder, sort]);
  const biggest = Math.max(1, ...folder.folders.map((f) => f.bytes));
  const loose = files.data?.files ?? [];

  return (
    <div>
      {/* Breadcrumb: the scan folder, then each folder on the way down. */}
      <nav className="flex flex-wrap items-center gap-1 text-sm text-muted-foreground">
        <button type="button" onClick={() => onOpen("")} className="sensitive flex items-center gap-1.5 hover:text-foreground">
          <HardDrive className="size-3.5" />
          {root.name}
        </button>
        {crumbs(path).map((crumb) => (
          <span key={crumb.path} className="flex items-center gap-1">
            <ChevronRight className="size-3.5 opacity-50" />
            <button type="button" onClick={() => onOpen(crumb.path)} className="sensitive hover:text-foreground">
              {crumb.name}
            </button>
          </span>
        ))}
      </nav>

      <h1 className="sensitive mt-4 break-words text-5xl font-black leading-[0.95] tracking-tight md:text-7xl">
        {folder.name}
      </h1>

      <div className="mt-5 flex flex-wrap items-baseline gap-x-6 gap-y-2 text-sm">
        <Stat value={folder.files.toLocaleString()} label={folder.files === 1 ? "video" : "videos"} />
        <Stat value={formatBytes(folder.bytes)} label="on disk" />
        {folder.folders.length > 0 && (
          <Stat value={folder.folders.length.toLocaleString()} label={folder.folders.length === 1 ? "folder" : "folders"} />
        )}
        {folder.files > 0 && <Stat value={`${Math.round(watchedShare * 100)}%`} label="watched" />}
      </div>
      {folder.files > 0 && (
        <div className="mt-3 h-px w-full max-w-xl bg-border">
          <div className="h-px bg-primary transition-[width] duration-500" style={{ width: `${watchedShare * 100}%` }} />
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground">
        <code className="sensitive max-w-full truncate font-mono">{fullPath}</code>
        <button
          type="button"
          onClick={() => {
            void navigator.clipboard?.writeText(fullPath);
            toast({ title: "Path copied" });
          }}
          className="flex items-center gap-1 hover:text-foreground"
        >
          <Copy className="size-3.5" /> Copy path
        </button>
        {path && (
          <button type="button" onClick={() => onOpen(parentPath(path))} className="flex items-center gap-1 hover:text-foreground">
            <CornerLeftUp className="size-3.5" /> Up a folder <kbd className="ml-1 font-sans opacity-60">⌫</kbd>
          </button>
        )}
      </div>

      {subfolders.length > 0 && (
        <section className="mt-14">
          <SectionHead title="Folders">
            <div className="flex gap-3 text-xs">
              {(["name", "size", "count"] as const).map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setSort(key)}
                  className={cn("transition-colors", sort === key ? "text-foreground" : "text-muted-foreground hover:text-foreground")}
                >
                  {key === "name" ? "Name" : key === "size" ? "Size" : "Videos"}
                </button>
              ))}
            </div>
          </SectionHead>
          <ul className="divide-y divide-border/50">
            {subfolders.map((child) => (
              <li key={child.path}>
                <button
                  type="button"
                  onClick={() => onOpen(child.path)}
                  className="group grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 gap-y-2 py-4 text-left sm:grid-cols-[minmax(0,1fr)_12rem_auto]"
                >
                  <span className="flex min-w-0 items-center gap-3">
                    <Folder className="size-5 shrink-0 text-muted-foreground transition-colors group-hover:text-primary" />
                    <span className="sensitive truncate text-lg font-semibold tracking-tight group-hover:underline group-hover:underline-offset-4">
                      {child.name}
                    </span>
                    {child.folders.length > 0 && (
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {child.folders.length} {child.folders.length === 1 ? "folder" : "folders"}
                      </span>
                    )}
                  </span>
                  {/* Share of the biggest folder here: a disk-usage bar, not a progress bar. */}
                  <span className="col-span-2 row-start-2 h-1 overflow-hidden rounded-full bg-border/60 sm:col-span-1 sm:row-start-auto">
                    <span className="block h-full rounded-full bg-primary/70" style={{ width: `${(child.bytes / biggest) * 100}%` }} />
                  </span>
                  <span className="text-right text-sm tabular-nums text-muted-foreground">
                    <span className="text-foreground">{child.files.toLocaleString()}</span> · {formatBytes(child.bytes)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="mt-14">
        <SectionHead title={subfolders.length > 0 ? "Loose in this folder" : "Videos"}>
          {loose.length > 0 && <span className="text-xs text-muted-foreground">{loose.length.toLocaleString()}</span>}
        </SectionHead>
        {files.isPending ? (
          <p className="py-6 text-sm text-muted-foreground">Loading…</p>
        ) : loose.length === 0 ? (
          <p className="py-6 text-sm text-muted-foreground">
            {subfolders.length > 0 ? "Everything here is in the folders above." : "No videos in this folder."}
          </p>
        ) : (
          <ul className={cn("divide-y divide-border/50 transition-opacity", files.isPlaceholderData && "opacity-50")}>
            {loose.map((file) => (
              <FileRow key={file.id} file={file} />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function FileRow({ file }: { file: DiskFile }) {
  const ext = extension(file.name);
  const length = formatDuration(file.durationSeconds);
  const progress =
    !file.watched && file.durationSeconds && file.positionSeconds > 0
      ? Math.min(1, file.positionSeconds / file.durationSeconds)
      : 0;
  const titleDiffers = file.title.trim() && !file.name.toLowerCase().startsWith(file.title.trim().toLowerCase());

  return (
    <li>
      <Link
        to="/watch/$itemId"
        params={{ itemId: String(file.id) }}
        className="group flex items-center gap-4 py-3"
      >
        <div className="relative aspect-video w-28 shrink-0 overflow-hidden rounded-md bg-muted sm:w-36">
          <img
            src={thumbnailUrl(file, "small")}
            alt=""
            loading="lazy"
            className="size-full object-cover transition-transform duration-300 group-hover:scale-105"
          />
          {progress > 0 && (
            <span className="absolute inset-x-0 bottom-0 h-0.5 bg-black/40">
              <span className="block h-full bg-primary" style={{ width: `${progress * 100}%` }} />
            </span>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <p className="sensitive truncate font-mono text-sm group-hover:underline group-hover:underline-offset-4">{file.name}</p>
          {titleDiffers && <p className="sensitive mt-0.5 truncate text-sm text-muted-foreground">{file.title}</p>}
          <p className="mt-1 flex flex-wrap items-center gap-x-3 text-xs tabular-nums text-muted-foreground">
            {ext && <span className="font-semibold tracking-wide">{ext}</span>}
            {length && <span>{length}</span>}
            <span>{formatBytes(file.sizeBytes)}</span>
            <span>{new Date(file.modifiedAt).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" })}</span>
          </p>
        </div>
        {file.watched && (
          <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground" title="Watched">
            <Check className="size-4 text-primary" />
            <span className="hidden sm:inline">Watched</span>
          </span>
        )}
      </Link>
    </li>
  );
}

/* ── Bits ─────────────────────────────────────────────────────────────── */

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <span>
      <span className="text-2xl font-bold tabular-nums tracking-tight">{value}</span>{" "}
      <span className="text-muted-foreground">{label}</span>
    </span>
  );
}

function SectionHead({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="mb-2 flex items-baseline justify-between gap-4 border-b border-border pb-2">
      <h2 className="text-xs font-semibold uppercase tracking-[0.2em] text-muted-foreground">{title}</h2>
      {children}
    </div>
  );
}

function NoRoots() {
  return (
    <div className="py-24 text-center">
      <p className="text-3xl font-bold tracking-tight">No folders yet.</p>
      <p className="mt-2 text-sm text-muted-foreground">
        Add a scan folder in{" "}
        <Link to="/settings" search={{ tab: "library" }} className="text-foreground underline underline-offset-2">
          Library settings
        </Link>{" "}
        and it shows up here after a scan.
      </p>
    </div>
  );
}

function Gone({ onBack }: { onBack: () => void }) {
  return (
    <div className="py-24">
      <p className="text-3xl font-bold tracking-tight">That folder's gone.</p>
      <p className="mt-2 text-sm text-muted-foreground">
        It may have been renamed or emptied since the last scan.{" "}
        <button type="button" onClick={onBack} className="text-foreground underline underline-offset-2">
          Back to the top
        </button>
      </p>
    </div>
  );
}
