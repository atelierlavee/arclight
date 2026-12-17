// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Plus, X } from "lucide-react";
import { fetchSettings, saveHeroSettings, type AppSettings, type HeroSettings, type HeroSource } from "@/lib/settingsApi";
import { thumbnailUrl } from "@/lib/mediaItemApi";
import { qk } from "@/lib/queryKeys";
import { cn } from "@/lib/utils";
import { SettingsSection, settingsInputClass } from "./SettingsSection";

const SOURCES: { value: HeroSource; label: string; detail: string }[] = [
  { value: "recent", label: "Newest", detail: "The video added last." },
  { value: "favorites", label: "Favourites", detail: "Your newest favourite." },
  { value: "random", label: "Random", detail: "A different video every visit." },
  { value: "manual", label: "Hand-picked", detail: "One of the videos you choose, a different one each visit." },
  {
    value: "muse",
    label: "Muse",
    detail: "Each profile's muse of the week: their best videos, under their name.",
  },
];

type Picked = { id: number; title: string };

async function fetchVideos(url: string): Promise<Picked[]> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Request failed: ${res.status}`);
  return ((await res.json()).items as Picked[]).map(({ id, title }) => ({ id, title }));
}

/**
 * What opens the home page: the big banner at the top. From the newest
 * video, a favourite, a random one, or a list you pick and order yourself.
 * One setting for the whole server, so the owner's to change.
 */
export function HomeBannerSection() {
  const queryClient = useQueryClient();
  const { data: settings } = useQuery({ queryKey: qk.settings, queryFn: fetchSettings });
  const source = settings?.hero.source ?? "recent";
  const save = useMutation({
    mutationFn: saveHeroSettings,
    onSuccess: (next) => {
      // The save answers with only what it changed ({ hero }), so it is
      // merged in: replacing the whole entry dropped the scan settings and
      // crashed the Library section that reads them.
      queryClient.setQueryData<AppSettings>(qk.settings, (current) => (current ? { ...current, hero: next.hero } : current));
      void queryClient.invalidateQueries({ queryKey: qk.heroItems });
      void queryClient.invalidateQueries({ queryKey: qk.homeBanner.picked });
    },
  });
  const choose = (hero: HeroSettings) => save.mutate(hero);

  return (
    <SettingsSection
      title="Home banner"
      description="The big picture that opens the home page, for everyone on this server."
    >
      <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Home banner">
        {SOURCES.map((option) => {
          const active = option.value === source;
          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={!settings || save.isPending}
              onClick={() => choose({ source: option.value, itemIds: settings?.hero.itemIds ?? [] })}
              className={cn(
                "rounded-lg border px-3.5 py-2.5 text-left transition-colors disabled:opacity-60",
                active ? "border-primary bg-primary/10" : "border-border hover:bg-accent/50",
              )}
            >
              <span className={cn("block text-sm font-semibold", active && "text-primary")}>{option.label}</span>
              <span className="block text-xs text-muted-foreground">{option.detail}</span>
            </button>
          );
        })}
      </div>

      {source === "manual" && settings && (
        <PickedList itemIds={settings.hero.itemIds} onChange={(itemIds) => choose({ source: "manual", itemIds })} saving={save.isPending} />
      )}
      {save.error && <p className="text-xs text-destructive">{save.error.message}</p>}
    </SettingsSection>
  );
}

/** The hand-picked banners: search to add, × to remove. Each change saves. */
function PickedList({
  itemIds,
  onChange,
  saving,
}: {
  itemIds: number[];
  onChange: (itemIds: number[]) => void;
  saving: boolean;
}) {
  // Titles for the saved ids, from the banner itself (it keeps their order),
  // plus any picked here since, so the list shows names straight away.
  const { data: current = [] } = useQuery({
    queryKey: qk.homeBanner.picked,
    queryFn: () => fetchVideos("/api/hero-items"),
  });
  // Titles of videos picked here since the last load, until it catches up.
  const [added, setAdded] = useState<Map<number, string>>(new Map());
  const titleOf = (id: number) => current.find((item) => item.id === id)?.title ?? added.get(id);

  const [term, setTerm] = useState("");
  const [searched, setSearched] = useState("");
  const { data: results = [], isFetching } = useQuery({
    queryKey: qk.homeBanner.search(searched),
    queryFn: () => fetchVideos(`/api/media-items?type=video&q=${encodeURIComponent(searched)}`),
    enabled: searched.length > 0,
  });

  return (
    <div className="space-y-4">
      {itemIds.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing picked yet. Until you add one, the banner falls back to today's pick.</p>
      ) : (
        <ol className="space-y-1.5">
          {itemIds.map((id) => (
            <li key={id} className="flex items-center gap-3 rounded-lg bg-secondary/40 p-1.5 pr-2">
              <img
                src={thumbnailUrl({ id }, "small")}
                alt=""
                className="sensitive aspect-video w-20 shrink-0 rounded object-cover"
              />
              <span className="sensitive min-w-0 flex-1 truncate text-sm">
                {titleOf(id) ?? "Video"}
              </span>
              <span className="flex shrink-0 items-center">
                <IconButton label="Remove" disabled={saving} onClick={() => onChange(itemIds.filter((other) => other !== id))}>
                  <X className="size-4" />
                </IconButton>
              </span>
            </li>
          ))}
        </ol>
      )}

      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          setSearched(term.trim());
        }}
      >
        <input
          value={term}
          onChange={(event) => setTerm(event.target.value)}
          placeholder="Find a video to add"
          aria-label="Find a video to add"
          className={settingsInputClass}
        />
        <button type="submit" className="shrink-0 rounded-md bg-secondary px-3 text-sm transition-colors hover:bg-accent">
          Search
        </button>
      </form>
      {isFetching && <Loader2 className="mx-auto size-4 animate-spin text-muted-foreground" />}
      {searched && !isFetching && results.length === 0 && (
        <p className="text-sm text-muted-foreground">No videos match that.</p>
      )}
      {results.length > 0 && (
        <ul className="max-h-72 space-y-1 overflow-y-auto">
          {results.slice(0, 20).map((video) => {
            const added = itemIds.includes(video.id);
            return (
              <li key={video.id}>
                <button
                  type="button"
                  disabled={added || saving}
                  onClick={() => {
                    setAdded((prev) => new Map(prev).set(video.id, video.title));
                    onChange([...itemIds, video.id]);
                  }}
                  className="flex w-full items-center gap-3 rounded-lg p-1.5 text-left transition-colors hover:bg-accent/50 disabled:opacity-50"
                >
                  <img src={thumbnailUrl({ id: video.id }, "small")} alt="" className="sensitive aspect-video w-16 shrink-0 rounded object-cover" />
                  <span className="sensitive min-w-0 flex-1 truncate text-sm">{video.title}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">{added ? "Added" : <Plus className="size-4" />}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function IconButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="rounded p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-30"
    >
      {children}
    </button>
  );
}
