// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useMemo, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ExternalLink, Loader2, Plus } from "lucide-react";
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
import { cn } from "@/lib/utils";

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
    <EditDialog title="Sync with StashDB" onClose={onClose} fixedHeight>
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
    <div className="flex min-h-0 flex-1 flex-col gap-3">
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
        <ul className="min-h-0 flex-1 space-y-1.5 overflow-y-auto">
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

  const setMany = (keys: string[], on: boolean) =>
    setTicks((current) => {
      const next = new Set(current);
      for (const key of keys) {
        if (on) next.add(key);
        else next.delete(key);
      }
      return next;
    });

  const castToOffer = scene.performers.filter((p) => !byStashId.get(p.id)?.onVideo);
  const tagsKnown = tagsToOffer.filter((t) => t.inLibrary);
  const tagsNew = tagsToOffer.filter((t) => !t.inLibrary);
  const tagKeys = tagsToOffer.map((t) => `t:${t.name}`);
  const tagsTicked = tagKeys.filter((key) => ticks.has(key)).length;
  const castNew = castToOffer.filter((p) => ticks.has(`p:${p.id}`)).length;
  const hasFields = showTitle || showDetails || showDate;
  const hasStudio = showStudio || showNetwork;
  const nothing =
    !hasFields && !scene.image && scene.performers.length === 0 && tagsToOffer.length === 0 && !hasStudio && !showChapters;

  // What Save will change, in a few words, for the bar at the foot.
  const changes = [
    showTitle && ticks.has("title") && "title",
    showDetails && ticks.has("details") && "description",
    showDate && ticks.has("date") && "date",
    scene.image && ticks.has("cover") && "cover",
    showStudio && ticks.has("studio") && "studio",
    showNetwork && ticks.has("network") && "network",
    plural(castNew, "performer"),
    plural(tagsTicked, "tag"),
    showChapters && ticks.has("chapters") && "chapters",
  ].filter(Boolean) as string[];

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Head, in place: what this video would be synced to. */}
      <div className="flex shrink-0 items-center gap-4 pb-4">
        {scene.image && <Picture url={scene.image} className="aspect-video w-28 shrink-0" />}
        <div className="min-w-0 flex-1">
          <a
            href={scene.url}
            target="_blank"
            rel="noreferrer"
            className="sensitive flex items-start gap-1.5 text-lg font-bold leading-tight hover:underline"
          >
            <span className="min-w-0 truncate">{scene.title ?? "Untitled"}</span>
            <ExternalLink className="mt-1 size-3.5 shrink-0 text-muted-foreground" />
          </a>
          <p className="sensitive truncate text-xs text-muted-foreground">
            {[scene.studio?.name, scene.date].filter(Boolean).join(" · ") || "StashDB"}
          </p>
          <button type="button" onClick={onPickAnother} className="mt-1 text-xs text-muted-foreground hover:text-foreground">
            Pick a different scene
          </button>
        </div>
      </div>

      {/* The middle scrolls; each section's name stays at its top while you're in it. */}
      <div className="-mx-5 min-h-0 flex-1 space-y-6 overflow-y-auto border-y border-border/50 px-5 pb-5">
        {nothing ? (
          <p className="pt-4 text-sm text-muted-foreground">StashDB has nothing here that this video doesn’t already have.</p>
        ) : (
          <>
            {(hasFields || scene.image) && (
              <Section title="Details">
                <div className="divide-y divide-border/50">
                  {showTitle && (
                    <Field label="Title" on={ticks.has("title")} onToggle={() => toggle("title")}>
                      {struck(item.title)}
                      <span className="sensitive">{scene.title}</span>
                    </Field>
                  )}
                  {showDate && (
                    <Field label="Release date" on={ticks.has("date")} onToggle={() => toggle("date")}>
                      {struck(item.releaseDate?.slice(0, 10))}
                      {scene.date}
                    </Field>
                  )}
                  {showDetails && scene.details && (
                    <Field label="Description" on={ticks.has("details")} onToggle={() => toggle("details")}>
                      <Clamped text={scene.details} />
                    </Field>
                  )}
                  {scene.image && (
                    <Field label="Cover" on={ticks.has("cover")} onToggle={() => toggle("cover")}>
                      <span className="flex items-center gap-3">
                        <Picture url={scene.image} className="aspect-video w-24 shrink-0" />
                        <span className="text-xs text-muted-foreground">
                          {ticks.has("cover")
                            ? item.thumbnailFile
                              ? "Use StashDB's, replacing yours"
                              : "Use StashDB's"
                            : "Keep yours"}
                        </span>
                      </span>
                    </Field>
                  )}
                </div>
              </Section>
            )}

            {scene.performers.length > 0 && (
              <Section title="Cast" count={castToOffer.length ? `${castNew} of ${castToOffer.length}` : undefined}>
                <div className="flex flex-wrap gap-2">
                  {scene.performers.map((p) => {
                    const lib = byStashId.get(p.id);
                    const note = lib?.onVideo
                      ? "on video"
                      : !lib?.performerId
                        ? "new"
                        : lib.libraryName !== p.name
                          ? `as ${lib.libraryName}`
                          : null;
                    return (
                      <Chip
                        key={p.id}
                        on={lib?.onVideo || ticks.has(`p:${p.id}`)}
                        locked={lib?.onVideo}
                        label={lib?.onVideo ? `${p.name} is already on this video` : undefined}
                        onClick={() => toggle(`p:${p.id}`)}
                        note={note}
                        leading={<Picture url={p.image} className="-ml-1.5 size-7 shrink-0" round />}
                      >
                        {p.name}
                      </Chip>
                    );
                  })}
                </div>
                {anyProfileWork && (
                  <Field label="Profiles" on={ticks.has("profiles")} onToggle={() => toggle("profiles")}>
                    <span className="text-muted-foreground">Fill in their photos and empty profile details</span>
                  </Field>
                )}
              </Section>
            )}

            {hasStudio && scene.studio && (
              <Section title="Studio">
                <div className="flex flex-wrap items-center gap-2">
                  {showStudio && (
                    <>
                      {item.studio && <span className="sensitive mr-1 text-sm text-muted-foreground line-through">{item.studio}</span>}
                      <Chip on={ticks.has("studio")} onClick={() => toggle("studio")} note={!library.studio?.studioId ? "new" : null}>
                        {scene.studio.name}
                      </Chip>
                    </>
                  )}
                  {showNetwork && scene.studio.network && (
                    <Chip
                      on={ticks.has("network")}
                      onClick={() => toggle("network")}
                      note={!library.studio?.networkInLibrary ? "new network" : "network"}
                    >
                      {scene.studio.network.name}
                    </Chip>
                  )}
                </div>
              </Section>
            )}

            {tagsToOffer.length > 0 && (
              <Section
                title="Tags"
                count={`${tagsTicked} of ${tagsToOffer.length}`}
                aside={
                  <span className="flex gap-3 text-xs normal-case tracking-normal">
                    <button type="button" onClick={() => setMany(tagKeys, true)} className="text-muted-foreground hover:text-foreground">
                      All
                    </button>
                    <button type="button" onClick={() => setMany(tagKeys, false)} className="text-muted-foreground hover:text-foreground">
                      None
                    </button>
                  </span>
                }
              >
                <div className="space-y-4">
                  {tagsKnown.length > 0 && (
                    <TagGroup label="In your library">
                      {tagsKnown.map((t) => (
                        <Chip key={t.name} on={ticks.has(`t:${t.name}`)} onClick={() => toggle(`t:${t.name}`)}>
                          {t.name}
                        </Chip>
                      ))}
                    </TagGroup>
                  )}
                  {tagsNew.length > 0 && (
                    <TagGroup label="New to your library">
                      {tagsNew.map((t) => (
                        <Chip key={t.name} on={ticks.has(`t:${t.name}`)} onClick={() => toggle(`t:${t.name}`)}>
                          {t.name}
                        </Chip>
                      ))}
                    </TagGroup>
                  )}
                </div>
              </Section>
            )}

            {showChapters && (
              <Section title="Chapters">
                <Field label="ThePornDB" on={ticks.has("chapters")} onToggle={() => toggle("chapters")}>
                  <span className="text-muted-foreground">
                    Find this scene's chapters by its studio and release date
                    {library.chapters.current > 0 && ` · it has ${library.chapters.current} now, kept if none are found`}
                  </span>
                </Field>
              </Section>
            )}
          </>
        )}

        {save.error && <p className="text-xs text-destructive">{save.error.message}</p>}
        {warnings.length > 0 && (
          <div className="space-y-2 rounded-md bg-secondary/40 p-3 text-xs">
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
      </div>

      {/* Foot, in place: what Save will do, and Save. */}
      {warnings.length === 0 && (
        <div className="flex shrink-0 flex-wrap items-center gap-3 pt-4">
          <p className="min-w-0 flex-1 text-xs text-muted-foreground">
            {changes.length > 0 ? <>Updates {listOf(changes)}</> : "Nothing ticked: saving only links the StashDB scene"}
          </p>
          <button
            type="button"
            onClick={() => save.mutate(false)}
            disabled={save.isPending}
            className={cn(
              "rounded-md px-4 py-2 text-sm font-medium disabled:opacity-50",
              onSaveAndDone ? "bg-secondary hover:bg-accent" : "bg-primary text-primary-foreground",
            )}
          >
            {save.isPending ? <Loader2 className="mx-auto size-4 animate-spin" /> : "Save"}
          </button>
          {onSaveAndDone && (
            <button
              type="button"
              onClick={() => save.mutate(true)}
              disabled={save.isPending}
              className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
            >
              Save & mark done
            </button>
          )}
        </div>
      )}
    </div>
  );
}

const struck = (text: string | null | undefined) =>
  text ? <span className="sensitive mr-2 text-muted-foreground line-through">{text}</span> : null;

function plural(count: number, word: string): string | false {
  return count > 0 && `${count} ${word}${count === 1 ? "" : "s"}`;
}

/** "a, b and c". */
function listOf(parts: string[]): string {
  return parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

function Section({
  title,
  count,
  aside,
  children,
}: {
  title: string;
  count?: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section>
      {/* Stays at the top of the scrolling middle while its section is in view. */}
      <div className="sticky top-0 z-[1] -mx-5 mb-3 flex items-baseline justify-between gap-3 bg-background px-5 pb-2 pt-4">
        <h3 className="text-[11px] font-semibold uppercase tracking-[0.25em] text-muted-foreground">
          {title}
          {count && <span className="ml-2 normal-case tracking-normal text-muted-foreground/70">{count}</span>}
        </h3>
        {aside}
      </div>
      <div className="space-y-3">{children}</div>
    </section>
  );
}

function TagGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground/80">{label}</p>
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
  );
}

/** One line of a field: its tick, its name, and what StashDB would put there. */
function Field({ label, on, onToggle, children }: { label: string; on: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <div className="flex items-start gap-3 py-2.5 text-sm">
      <button
        type="button"
        onClick={onToggle}
        aria-pressed={on}
        aria-label={`${on ? "Don't update" : "Update"} ${label.toLowerCase()}`}
        className={cn(
          "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full transition-colors",
          on ? "bg-primary text-primary-foreground" : "bg-secondary text-transparent hover:text-muted-foreground",
        )}
      >
        <Check className="size-3" />
      </button>
      <span className="w-24 shrink-0 pt-0.5 text-xs text-muted-foreground">{label}</span>
      <span className={cn("min-w-0 flex-1 transition-opacity", !on && "opacity-50")}>{children}</span>
    </div>
  );
}

/** A long description, two lines until asked for the rest. */
function Clamped({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="text-muted-foreground">
      <span className={cn("sensitive block", !open && "line-clamp-2")}>{text}</span>
      {text.length > 140 && (
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            setOpen((was) => !was);
          }}
          className="mt-1 text-xs text-foreground/80 hover:text-foreground"
        >
          {open ? "Less" : "More"}
        </button>
      )}
    </span>
  );
}

/**
 * A pick you can switch on and off: filled when it will be added, faint when
 * not. `locked` is one already on the video, shown for completeness.
 */
function Chip({
  on,
  onClick,
  locked = false,
  label,
  note,
  leading,
  size = "md",
  children,
}: {
  on: boolean;
  onClick: () => void;
  locked?: boolean;
  /** A name for screen readers when the visible text isn't the whole story. */
  label?: string;
  note?: string | null;
  leading?: ReactNode;
  size?: "sm" | "md";
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={locked ? undefined : onClick}
      disabled={locked}
      aria-pressed={on}
      aria-label={label}
      className={cn(
        "inline-flex max-w-full items-center gap-1.5 rounded-full transition-colors",
        size === "sm" ? "px-2.5 py-1 text-xs" : "px-3 py-1.5 text-sm",
        locked
          ? "cursor-default bg-secondary/60 text-muted-foreground"
          : on
            ? "bg-primary/90 text-primary-foreground hover:bg-primary"
            : "bg-secondary/50 text-muted-foreground hover:bg-secondary hover:text-foreground",
      )}
    >
      {leading}
      {on ? <Check className="size-3.5 shrink-0" /> : <Plus className="size-3.5 shrink-0 opacity-70" />}
      <span className="sensitive truncate">{children}</span>
      {note && <span className={cn("shrink-0 text-[10px] uppercase tracking-wide", on && !locked ? "opacity-80" : "opacity-60")}>{note}</span>}
    </button>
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
