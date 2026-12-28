// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FollowButton } from "@/components/FollowButton";
import { getRouteApi, Link } from "@tanstack/react-router";
import { channelLink } from "@/lib/channelsApi";
import { Building2, Link2, Tv } from "lucide-react";
import { StashDbStudioDialog } from "@/components/StashDbStudioDialog";
import { fetchStashDbStatus } from "@/lib/stashdbApi";
import { useLightTheme } from "@/lib/appearance";
import { cn } from "@/lib/utils";
import { useIsOwner } from "@/lib/profile";
import { AppShell } from "@/components/AppShell";
import { AlbumRow } from "@/components/AlbumRow";
import { MediaGrid } from "@/components/MediaGrid";
import { PerformerCoPerformers } from "@/components/PerformerCoPerformers";
import { thumbnailUrl } from "@/lib/mediaItemApi";
import { fetchStudio, saveStudio, setStudioFollowed, type StudioDetail } from "@/lib/studioApi";
import { Switch } from "@/components/SettingsSection";
import { useToast } from "@/lib/toast";
import { PlaySurface } from "@/components/PlaySurface";
import { Breadcrumbs } from "@/components/Breadcrumbs";
import { StudioNetwork } from "@/components/StudioNetwork";
import { qk } from "@/lib/queryKeys";

const routeApi = getRouteApi("/studio/$studioId");

function formatDuration(seconds: number): string | null {
  if (!seconds) return null;
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.round((seconds % 3600) / 60);
  return hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;
}

/**
 * The shape of a studio's catalogue in one line, mirroring PerformerStats.
 *
 * Every figure comes from the same set the grid below renders, so the numbers
 * and the page can't disagree. Parts that would be noise are dropped rather
 * than printed as zeroes.
 */
function StudioStats({ studio }: { studio: StudioDetail }) {
  const duration = formatDuration(studio.totalDurationSeconds);
  const years = studio.years
    .map((y) => y.year)
    .filter((y): y is number => y !== null);
  const [from, to] = [Math.min(...years), Math.max(...years)];

  const parts: string[] = [
    `${studio.videoCount} ${studio.videoCount === 1 ? "video" : "videos"}`,
  ];
  if (duration) parts.push(duration);
  if (studio.performers.length > 0) {
    parts.push(
      `${studio.performers.length} ${studio.performers.length === 1 ? "muse" : "muses"}`,
    );
  }
  if (studio.albumCount > 0) {
    parts.push(
      `${studio.albumCount} ${studio.albumCount === 1 ? "album" : "albums"}`,
    );
  }
  if (years.length > 0) parts.push(from === to ? `${from}` : `${from}–${to}`);
  if (studio.watch.unwatched > 0)
    parts.push(`${studio.watch.unwatched} unwatched`);

  return (
    <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
      {parts.map((part, index) => (
        <span key={part} className="flex items-center gap-2">
          {index > 0 && <span className="text-muted-foreground/40">·</span>}
          <span
            className={
              index === 0 ? "font-medium text-foreground/90" : undefined
            }
          >
            {part}
          </span>
        </span>
      ))}
    </div>
  );
}

export function StudioPage() {
  const { studioId } = routeApi.useParams();
  const id = Number(studioId);

  const { data: studio, isError } = useQuery({
    queryKey: qk.studio.detail(id),
    queryFn: () => fetchStudio(id),
  });
  const queryClient = useQueryClient();
  const isOwner = useIsOwner();
  // On a light page the frame behind the name is washed out toward the page
  // rather than dimmed, and the name is written in the page's colours.
  const light = useLightTheme();
  // Linking needs a StashDB key; only the owner is ever asked.
  const { data: stashDb } = useQuery({ queryKey: qk.stashDbStatus, queryFn: fetchStashDbStatus, enabled: isOwner });
  const [linking, setLinking] = useState(false);

  if (isError) {
    return (
      <AppShell title="Studio not found">
        <p className="px-4 text-sm text-muted-foreground md:px-6">
          That studio doesn’t exist — it may have been removed when its last
          video went away.
        </p>
      </AppShell>
    );
  }

  // A frame from one of their videos, since a studio has no artwork of its
  // own — there's no external metadata source here to fetch a logo from, and
  // nothing to upload one against yet.
  const backdrop =
    studio?.bannerItemId != null
      ? thumbnailUrl({ id: studio.bannerItemId })
      : null;

  return (
    <AppShell>
      {/* At least this tall, and taller when its details need the room: on a
          phone the name, counts and buttons outgrow a fixed height and rose
          up under the top bar. */}
      <section
        className={cn(
          "relative flex min-h-56 w-full items-end overflow-hidden sm:min-h-72",
          !light && "opening-dark keep-dark bg-background text-foreground",
        )}
      >
        {backdrop ? (
          <img
            src={backdrop}
            alt=""
            // Blurred and dimmed: it's one video's frame standing in for a
            // whole catalogue, so it should read as texture rather than as a
            // claim about what you're looking at.
            className={cn(
              "absolute inset-0 h-full w-full scale-110 object-cover blur-sm",
              light ? "opacity-35 saturate-50" : "brightness-[0.45]",
            )}
          />
        ) : (
          <div className="absolute inset-0 bg-gradient-to-br from-secondary to-background" />
        )}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-background to-transparent" />

        <div className="relative flex w-full items-end gap-3 px-4 pb-4 pt-[76px] md:gap-4 md:px-6 md:pb-5">
          <div
            className={cn(
              "flex size-12 shrink-0 items-center justify-center rounded-lg ring-1 backdrop-blur-sm sm:size-16 md:size-20",
              light ? "bg-card/80 ring-border" : "bg-black/50 ring-white/15",
            )}
          >
            <Building2 className={cn("size-6 sm:size-7 md:size-9", light ? "text-foreground/70" : "text-white/80")} />
          </div>
          <div className="min-w-0 flex-1 space-y-1.5 pb-1">
            <div className="flex items-center gap-3">
              <h1
                className={cn(
                  "sensitive truncate text-xl font-bold tracking-tight sm:text-3xl md:text-4xl",
                  light ? "text-foreground" : "text-white drop-shadow",
                )}
              >
                {studio?.name ?? " "}
              </h1>
              {studio && (
                <FollowButton
                  tone={light ? "default" : "overlay"}
                  followed={studio.followedAt !== null}
                  name={studio.name}
                  onToggle={async (next) => {
                    await setStudioFollowed(studio.id, next);
                    await queryClient.invalidateQueries({ queryKey: qk.studio.detail(studio.id) });
                  }}
                />
              )}
              {/* The studio, and its sites if it's a network, as a live channel. */}
              {studio && (
                <Link
                  {...channelLink("studio", studio.id)}
                  aria-label={`Watch ${studio.name} as a channel`}
                  title="Watch as a channel"
                  className={cn(
                    "flex size-9 shrink-0 items-center justify-center rounded-full transition-colors",
                    light
                      ? "text-foreground/70 hover:bg-foreground/10 hover:text-foreground"
                      : "text-white/70 hover:bg-white/10 hover:text-white",
                  )}
                >
                  <Tv className="size-5" />
                </Link>
              )}
              {studio && isOwner && stashDb?.configured && (
                <button
                  type="button"
                  onClick={() => setLinking(true)}
                  aria-label={studio.stashdbId ? "Linked to StashDB" : "Link to StashDB"}
                  title={studio.stashdbId ? "Linked to StashDB" : "Link to StashDB"}
                  className={
                    "flex size-9 shrink-0 items-center justify-center rounded-full transition-colors " +
                    (light ? "hover:bg-foreground/10 " : "hover:bg-white/10 ") +
                    (studio.stashdbId
                      ? "text-primary"
                      : light
                        ? "text-foreground/70 hover:text-foreground"
                        : "text-white/70 hover:text-white")
                  }
                >
                  <Link2 className="size-5" />
                </button>
              )}
            </div>
            {studio && <StudioStats studio={studio} />}
            {studio && (
              <PlaySurface
                source={{
                  type: "library",
                  studio: studio.name,
                  tag: null,
                  performer: null,
                  kind: null,
                  q: null,
                }}
                label="Studio playback"
              />
            )}
          </div>
        </div>
      </section>
      {linking && studio && <StashDbStudioDialog studio={studio} onClose={() => setLinking(false)} />}

      {studio && (
        <div className="px-4 pt-5 md:px-6">
          <Breadcrumbs
            section="muses"
            items={[
              { label: "Studios", to: "/studios" },
              { label: studio.name },
            ]}
          />
          <div className="mt-4">
            <StudioNetwork studio={studio} />
          </div>
          {isOwner && studio.hasLogo && <HideWatermark studio={studio} />}
        </div>
      )}

      {studio && (
        <div className="space-y-8 px-4 py-6 md:px-6 md:py-8">
          <PerformerCoPerformers
            performers={studio.performers}
            title="Featuring"
          />

          <AlbumRow studio={studio.name} />

          <section className="space-y-3">
            <h2 className="text-xl font-semibold tracking-tight sm:text-2xl">
              Videos
            </h2>
            {/* The grid brings its own Sort and Year controls, and pages as
                you scroll — so a studio with hundreds of scenes costs one
                page of requests rather than all of them. */}
            <MediaGrid
              source={{
                type: "library",
                studio: studio.name,
                tag: null,
                performer: null,
                kind: null,
                q: null,
              }}
            />
          </section>
        </div>
      )}
    </AppShell>
  );
}

/**
 * Hide logo for a whole studio: the default for all its videos, shown once
 * the same watermark was found across several of them. A video's own
 * choice in the player still wins.
 */
function HideWatermark({ studio }: { studio: StudioDetail }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [saving, setSaving] = useState(false);

  async function change(hideLogo: boolean) {
    setSaving(true);
    try {
      await saveStudio(studio.id, { hideLogo });
      await queryClient.invalidateQueries({ queryKey: qk.studio.detail(studio.id) });
      // Every open video of theirs picks up the new default.
      await queryClient.invalidateQueries({ queryKey: qk.mediaItem.all });
    } catch {
      toast({ title: "Could not change Hide its watermark", variant: "error" });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mt-4 flex max-w-md items-center gap-3">
      <label htmlFor="studio-hide-logo" className="flex-1">
        <span className="block text-sm font-medium">Hide its watermark</span>
        <span className="block text-xs text-muted-foreground">
          Crops it off while its videos play. Each video can still be changed in the player's Picture panel.
        </span>
      </label>
      <Switch id="studio-hide-logo" checked={studio.hideLogo ?? false} disabled={saving} onChange={(next) => void change(next)} />
    </div>
  );
}
