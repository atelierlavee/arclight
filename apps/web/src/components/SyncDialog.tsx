// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useMemo, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, Loader2 } from "lucide-react";
import { EditDialog } from "./EditDialog";
import { EDIT_INPUT } from "@/lib/editForm";
import type { MediaItemDetail } from "@/lib/mediaItemApi";
import {
  fetchStashDbScene,
  searchStashDbScenes,
  syncItem,
  type StashDbFullScene,
  type SyncChoices,
  type SyncLibrary,
  type SyncResult,
} from "@/lib/stashdbApi";
import { invalidateItemEverywhere } from "@/lib/invalidate";
import { qk } from "@/lib/queryKeys";

/**
 * One sync per video. Pick the StashDB scene once, and everything connected
 * to it fills in from that one match: the video's details, cover and tags,
 * its cast (with their photos and profiles), and its studio with the network
 * above it.
 *
 * A video already synced opens straight on its scene, with no search. In the
 * review step gaps are ticked and anything you set yourself is not, and
 * nothing is written until you save. The page only sends the scene id and
 * what is ticked; the server fetches the scene again itself.
 */
export function SyncDialog({
  item,
  onClose,
  onSaveAndDone,
}: {
  item: MediaItemDetail;
  onClose: () => void;
  /** When given (the Inbox), a "Save & mark done" button that calls it after saving. */
  onSaveAndDone?: () => void;
}) {
  const [sceneId, setSceneId] = useState<string | null>(item.stashdbSceneId ?? null);

  return (
    <EditDialog title="Sync with StashDB" onClose={onClose}>
      {sceneId ? (
        <ReviewStep
          item={item}
          sceneId={sceneId}
          onPickAnother={() => setSceneId(null)}
          onClose={onClose}
          onSaveAndDone={onSaveAndDone}
        />
      ) : (
        <SearchStep initial={item.title} onPick={setSceneId} />
      )}
    </EditDialog>
  );
}

function SearchStep({ initial, onPick }: { initial: string; onPick: (id: string) => void }) {
  const [term, setTerm] = useState(initial);
  const [searched, setSearched] = useState(initial);
  const results = useQuery({
    queryKey: qk.stashDbScenes(searched),
    queryFn: () => searchStashDbScenes(searched),
    // A request to someone else's server: once per search, not refreshed.
    staleTime: Infinity,
    retry: false,
  });

  return (
    <div className="space-y-3">
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (term.trim()) setSearched(term.trim());
        }}
      >
        <input
          value={term}
          onChange={(event) => setTerm(event.target.value)}
          className={EDIT_INPUT}
          aria-label="Search StashDB"
          autoFocus
        />
        <button type="submit" className="shrink-0 rounded-md bg-secondary px-3 text-sm transition-colors hover:bg-accent">
          Search
        </button>
      </form>

      {results.isFetching ? (
        <Loader2 className="mx-auto size-4 animate-spin text-muted-foreground" />
      ) : results.error ? (
        <p className="text-xs text-destructive">{results.error.message}</p>
      ) : results.data?.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing on StashDB for that. Try fewer words.</p>
      ) : (
        <ul className="space-y-1.5">
          {results.data?.map((candidate) => (
            <li key={candidate.id} className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onPick(candidate.id)}
                className="flex min-w-0 flex-1 items-center gap-3 rounded-md border border-border px-2 py-2 text-left transition-colors hover:bg-accent"
              >
                <Picture url={candidate.image} className="aspect-video w-20 shrink-0" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{candidate.title ?? "Untitled"}</span>
                  <span className="block text-xs text-muted-foreground">
                    {[candidate.studio?.name, candidate.date, candidate.performers.map((p) => p.name).join(", ")]
                      .filter(Boolean)
                      .join(" · ") || "No details"}
                  </span>
                </span>
              </button>
              <a
                href={candidate.url}
                target="_blank"
                rel="noreferrer"
                title="Open on StashDB"
                className="shrink-0 text-muted-foreground hover:text-foreground"
              >
                <ExternalLink className="size-4" />
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ReviewStep({
  item,
  sceneId,
  onPickAnother,
  onClose,
  onSaveAndDone,
}: {
  item: MediaItemDetail;
  sceneId: string;
  onPickAnother: () => void;
  onClose: () => void;
  onSaveAndDone?: () => void;
}) {
  const loaded = useQuery({
    queryKey: qk.stashDbScene(sceneId, item.id),
    queryFn: () => fetchStashDbScene(sceneId, item.id),
    staleTime: Infinity,
    retry: false,
  });

  if (loaded.isPending) return <Loader2 className="mx-auto size-4 animate-spin text-muted-foreground" />;
  if (loaded.error) {
    return (
      <div className="space-y-3">
        <p className="text-xs text-destructive">{loaded.error.message}</p>
        <button type="button" onClick={onPickAnother} className="text-xs text-muted-foreground hover:text-foreground">
          Search again
        </button>
      </div>
    );
  }
  return (
    <Review
      item={item}
      scene={loaded.data.scene}
      library={loaded.data.library}
      onPickAnother={onPickAnother}
      onClose={onClose}
      onSaveAndDone={onSaveAndDone}
    />
  );
}

/** Keys: title, details, date, cover, studio, network, profiles, p:<stashdb id>, t:<tag>. */
function defaultTicks(item: MediaItemDetail, scene: StashDbFullScene, library: SyncLibrary): Set<string> {
  const ticks = new Set<string>();
  // A title still taken from the file name is a gap; one you typed is not.
  if (scene.title && scene.title !== item.title && item.titleSource !== "user") ticks.add("title");
  if (scene.details && !item.description) ticks.add("details");
  if (scene.date && !item.releaseDate) ticks.add("date");
  if (scene.image && !item.thumbnailFile) ticks.add("cover");
  if (scene.studio && !item.studio) ticks.add("studio");
  if (scene.studio?.network && library.studio && !library.studio.hasNetwork) ticks.add("network");
  ticks.add("profiles");
  for (const p of library.performers) if (!p.onVideo) ticks.add(`p:${p.stashdbId}`);
  for (const t of library.tags) if (!t.onVideo && t.inLibrary) ticks.add(`t:${t.name}`);
  // Only worth asking when the video has none: a re-sync keeps what it has
  // unless you tick it.
  if (library.chapters.available && library.chapters.current === 0) ticks.add("chapters");
  return ticks;
}

function Review({
  item,
  scene,
  library,
  onPickAnother,
  onClose,
  onSaveAndDone,
}: {
  item: MediaItemDetail;
  scene: StashDbFullScene;
  library: SyncLibrary;
  onPickAnother: () => void;
  onClose: () => void;
  onSaveAndDone?: () => void;
}) {
  const queryClient = useQueryClient();
  const [ticks, setTicks] = useState(() => defaultTicks(item, scene, library));
  const [warnings, setWarnings] = useState<string[]>([]);
  const toggle = (key: string) =>
    setTicks((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const byStashId = useMemo(() => new Map(library.performers.map((p) => [p.stashdbId, p])), [library]);
  const tagsToOffer = library.tags.filter((t) => !t.onVideo);
  const studioSame = !!scene.studio && scene.studio.name.toLowerCase() === (item.studio ?? "").toLowerCase();
  const showTitle = !!scene.title && scene.title !== item.title;
  const showDetails = !!scene.details && scene.details !== item.description;
  const showDate = !!scene.date && scene.date !== (item.releaseDate ?? "").slice(0, 10);
  const showStudio = !!scene.studio && !studioSame;
  const showNetwork = !!scene.studio?.network && !!library.studio && !library.studio.hasNetwork;
  // Chapters are matched by studio and release date, so the scene needs both.
  const showChapters = library.chapters.available && !!scene.studio && !!scene.date;
  const anyProfileWork = library.performers.some((p) => p.fills.length > 0 || (!p.hasPhoto && scene.performers.some((s) => s.id === p.stashdbId && s.image)));

  const save = useMutation({
    mutationFn: (_done: boolean): Promise<SyncResult> => {
      const choices: SyncChoices = {
        title: ticks.has("title"),
        details: ticks.has("details"),
        date: ticks.has("date"),
        cover: ticks.has("cover"),
        // The studio row only appears when it differs; an equal one is still
        // linked (StashDB id, network) when the network is ticked.
        studio: ticks.has("studio") || (studioSame && ticks.has("network")),
        network: ticks.has("network"),
        profiles: ticks.has("profiles"),
        performers: scene.performers.filter((p) => ticks.has(`p:${p.id}`) || byStashId.get(p.id)?.onVideo).map((p) => p.id),
        tags: tagsToOffer.filter((t) => ticks.has(`t:${t.name}`)).map((t) => t.name),
        chapters: showChapters && ticks.has("chapters"),
      };
      return syncItem(item.id, scene.id, choices);
    },
    onSuccess: (result, done) => {
      invalidateItemEverywhere(queryClient, item.id);
      void queryClient.invalidateQueries({ queryKey: qk.performers.all });
      void queryClient.invalidateQueries({ queryKey: qk.performer.all });
      void queryClient.invalidateQueries({ queryKey: qk.tags });
      void queryClient.invalidateQueries({ queryKey: qk.studios.all });
      void queryClient.invalidateQueries({ queryKey: qk.stashDbSceneAll });
      setAndDone(done);
      setWarnings(result.warnings);
      if (result.warnings.length === 0) finish(done);
    },
  });
  // Kept for the warnings' OK button, which finishes what the save started.
  const [andDone, setAndDone] = useState(false);
  function finish(done: boolean) {
    if (done && onSaveAndDone) onSaveAndDone();
    onClose();
  }

  function row(key: string, label: string, body: ReactNode) {
    return (
      <li key={key}>
        <label className="flex cursor-pointer items-start gap-3 rounded-md px-2 py-1.5 hover:bg-accent/50">
          <input type="checkbox" checked={ticks.has(key)} onChange={() => toggle(key)} className="mt-1" />
          <span className="min-w-0 flex-1 text-sm">
            <span className="block text-[11px] uppercase tracking-wide text-muted-foreground">{label}</span>
            {body}
          </span>
        </label>
      </li>
    );
  }
  const badge = (text: string) => (
    <span className="ml-2 rounded bg-secondary px-1.5 py-0.5 text-[10px] text-muted-foreground">{text}</span>
  );
  const struck = (text: string | null | undefined) =>
    text ? <span className="mr-2 text-muted-foreground line-through">{text}</span> : null;

  const videoRows = [
    showTitle && row("title", "Title", <>{struck(item.title)}{scene.title}</>),
    showDetails && row("details", "Details", <span className="line-clamp-3 text-muted-foreground">{scene.details}</span>),
    showDate && row("date", "Release date", <>{struck(item.releaseDate?.slice(0, 10))}{scene.date}</>),
    scene.image &&
      row(
        "cover",
        item.thumbnailFile ? "Cover · replaces your thumbnail" : "Cover",
        <Picture url={scene.image} className="mt-1 aspect-video w-full max-w-72" />,
      ),
    ...tagsToOffer.map((t) => row(`t:${t.name}`, "Tag", <>{t.name}{!t.inLibrary && badge("new")}</>)),
  ].filter(Boolean);

  const castRows = scene.performers.map((p) => {
    const lib = byStashId.get(p.id);
    const detail = lib?.performerId
      ? lib.libraryName !== p.name
        ? `in your library as ${lib.libraryName}`
        : null
      : "new";
    const body = (
      <span className="flex items-center gap-3">
        <Picture url={p.image} className="size-10 shrink-0 rounded-full" round />
        <span className="min-w-0">
          {p.name}
          {detail && badge(detail)}
          {lib?.onVideo && badge("on this video")}
        </span>
      </span>
    );
    if (lib?.onVideo) {
      return (
        <li key={p.id}>
          <div className="flex items-start gap-3 rounded-md px-2 py-1.5">
            <input type="checkbox" checked disabled aria-label={`${p.name} is already on this video`} className="mt-1" />
            <span className="min-w-0 flex-1 text-sm">
              <span className="block text-[11px] uppercase tracking-wide text-muted-foreground">Performer</span>
              {body}
            </span>
          </div>
        </li>
      );
    }
    return row(`p:${p.id}`, "Performer", body);
  });

  const studioRows = [
    showStudio && scene.studio &&
      row(
        "studio",
        "Studio",
        <>
          {struck(item.studio)}
          {scene.studio.name}
          {!library.studio?.studioId && badge("new")}
        </>,
      ),
    showNetwork && scene.studio?.network &&
      row(
        "network",
        "Network",
        <>
          {scene.studio.network.name}
          {!library.studio?.networkInLibrary && badge("new")}
        </>,
      ),
  ].filter(Boolean);

  const nothing = videoRows.length === 0 && castRows.length === 0 && studioRows.length === 0 && !showChapters;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 text-sm">
        <a href={scene.url} target="_blank" rel="noreferrer" className="flex min-w-0 items-center gap-1.5 font-medium hover:underline">
          <span className="truncate">{scene.title ?? "Untitled"}</span>
          <ExternalLink className="size-3.5 shrink-0 text-muted-foreground" />
        </a>
        <button type="button" onClick={onPickAnother} className="shrink-0 text-xs text-muted-foreground hover:text-foreground">
          Pick a different scene
        </button>
      </div>

      {nothing ? (
        <p className="text-sm text-muted-foreground">StashDB has nothing here that this video doesn’t already have.</p>
      ) : (
        <>
          {videoRows.length > 0 && <Section title="Video">{videoRows}</Section>}
          {castRows.length > 0 && (
            <Section title="Cast">
              {castRows}
              {anyProfileWork &&
                row("profiles", "Profiles", <span className="text-muted-foreground">Fill in their photos and empty profile details</span>)}
            </Section>
          )}
          {studioRows.length > 0 && <Section title="Studio">{studioRows}</Section>}
          {showChapters && (
            <Section title="Chapters">
              {row(
                "chapters",
                "ThePornDB",
                <span className="text-muted-foreground">
                  Find this scene's chapters by its studio and release date
                  {library.chapters.current > 0 && ` · it has ${library.chapters.current} now, kept if none are found`}
                </span>,
              )}
            </Section>
          )}
        </>
      )}

      {save.error && <p className="text-xs text-destructive">{save.error.message}</p>}
      {warnings.length > 0 && (
        <div className="space-y-2 rounded-md border border-border bg-secondary/30 p-3 text-xs">
          <p>Synced, with some pictures missing:</p>
          <ul className="list-disc pl-4 text-muted-foreground">
            {warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
          <button type="button" onClick={() => finish(andDone)} className="rounded-md bg-secondary px-3 py-1 hover:bg-accent">
            OK
          </button>
        </div>
      )}

      {warnings.length === 0 && (
        <div className="flex gap-2">
          {onSaveAndDone && (
            <button
              type="button"
              onClick={() => save.mutate(true)}
              disabled={save.isPending}
              className="flex-1 rounded-md bg-primary px-3 py-1.5 text-sm text-primary-foreground disabled:opacity-50"
            >
              Save & mark done
            </button>
          )}
          <button
            type="button"
            onClick={() => save.mutate(false)}
            disabled={save.isPending}
            className={
              onSaveAndDone
                ? "rounded-md border border-border px-3 py-1.5 text-sm hover:bg-accent disabled:opacity-50"
                : "w-full rounded-md bg-primary px-3 py-1.5 text-sm text-primary-foreground disabled:opacity-50"
            }
          >
            {save.isPending ? <Loader2 className="mx-auto size-4 animate-spin" /> : "Save"}
          </button>
        </div>
      )}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-1">
      <h3 className="px-2 text-xs font-semibold text-muted-foreground">{title}</h3>
      <ul className="space-y-0.5">{children}</ul>
    </section>
  );
}

/** A picture straight from StashDB; the page already talks to StashDB for the lookup. */
function Picture({ url, className, round }: { url: string | null; className?: string; round?: boolean }) {
  return (
    <span className={`block overflow-hidden bg-secondary ${round ? "rounded-full" : "rounded"} ${className ?? ""}`}>
      {url && <img src={url} alt="" loading="lazy" referrerPolicy="no-referrer" className="size-full object-cover" />}
    </span>
  );
}
