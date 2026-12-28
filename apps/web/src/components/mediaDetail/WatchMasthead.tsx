// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useState } from "react";
import {
  CircleCheck,
  Clock,
  Copy,
  DatabaseZap,
  Droplets,
  Eye,
  EyeOff,
  FastForward,
  Heart,
  Inbox,
  LayoutGrid,
  ListEnd,
  ListStart,
  MoreHorizontal,
  Pencil,
  Play,
  Trophy,
  Undo2,
} from "lucide-react";
import { Breadcrumbs, type Breadcrumb } from "../Breadcrumbs";
import { ContextMenu, type ContextMenuEntry, type ContextMenuState } from "../ContextMenu";
import { EditableTitle } from "../EditableTitle";
import { SyncDialog } from "../SyncDialog";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { moveBackToInbox } from "@/lib/stashdbApi";
import { fetchStashDbStatus } from "@/lib/stashdbApi";
import { qk } from "@/lib/queryKeys";
import { formatTimestamp } from "@/lib/scrubSprite";
import type { MediaItemDetail } from "@/lib/mediaItemApi";
import { suggestedFilename } from "@/lib/suggestedFilename";
import { cn, formatDuration } from "@/lib/utils";
import { useToast } from "@/lib/toast";

/** One button inside the grouped action pill. */
function PillAction({
  label,
  onClick,
  pressed,
  disabled,
  children,
}: {
  label: string;
  onClick: (event: React.MouseEvent<HTMLButtonElement>) => void;
  pressed?: boolean;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={pressed}
      aria-label={label}
      title={label}
      className="flex size-10 shrink-0 items-center justify-center rounded-full text-foreground/80 transition-colors hover:bg-foreground/10 hover:text-foreground disabled:opacity-50 md:size-11"
    >
      {children}
    </button>
  );
}

/**
 * The head of the watch page, under the video: where it's from and its name,
 * then play and the everyday actions, with the rarer ones folded into a menu.
 * Who's in it and your rating are in the Overview tab below.
 */
export function WatchMasthead({
  item,
  seriesName,
  playing,
  canResume,
  editing,
  isOwner,
  watchedPending,
  organisedPending,
  hallOfFamePin,
  onStartPlaying,
  onToggleFavorite,
  onToggleWatched,
  onToggleWatchLater,
  onOpenContactSheet,
  onQueue,
  onSetHallOfFamePin,
  onCountO,
  onToggleOrganised,
  onEdit,
  canEdit,
  onActionStartsHere,
  onClearActionStart,
}: {
  item: MediaItemDetail;
  seriesName: string | null;
  playing: boolean;
  canResume: boolean;
  editing: boolean;
  isOwner: boolean;
  watchedPending: boolean;
  organisedPending: boolean;
  hallOfFamePin: number;
  onStartPlaying: (positionSeconds: number) => void;
  onToggleFavorite: (next: boolean) => void;
  onToggleWatched: (next: boolean) => void;
  onToggleWatchLater: (next: boolean) => void;
  onOpenContactSheet: () => void;
  onQueue: (next: boolean) => void;
  onSetHallOfFamePin: (id: number) => void;
  onCountO: () => void;
  onToggleOrganised: (next: boolean) => void;
  /** Opens Edit details, where the library's own actions live. */
  onEdit: () => void;
  /** Whether Edit details can open here (the owner, not on a phone). */
  canEdit: boolean;
  /** Saves where the action starts as the current moment; absent when it can't be set here. */
  onActionStartsHere?: () => void;
  /** Clears a point set by hand; absent when there isn't one. */
  onClearActionStart?: () => void;
}) {
  const isVideo = item.itemType === "video";
  const pinned = hallOfFamePin === item.id;
  const [menu, setMenu] = useState<ContextMenuState | null>(null);
  const { toast } = useToast();
  // The tidy name the Inbox suggests, for renaming the file if you want to:
  // "[Studio] Performer 1, Performer 2 - MM.DD.YYYY - Title", without the
  // extension. The scanner doesn't read it; it is only for you.
  const suggestion = suggestedFilename({
    studio: item.studio,
    performers: item.performers.map((p) => p.name),
    date: item.releaseDate,
    title: item.title,
    currentName: null,
  });
  // Sync with StashDB: the owner's, for videos, once a key is set.
  const { data: stashDb } = useQuery({
    queryKey: qk.stashDbStatus,
    queryFn: fetchStashDbStatus,
    enabled: isOwner && isVideo,
  });
  const canSync = isOwner && isVideo && !!stashDb?.configured;
  const [syncing, setSyncing] = useState(false);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  // A video marked done before it was synced goes back to the Inbox, which
  // opens on it so it can be synced and marked done again.
  async function backToInbox() {
    await moveBackToInbox(item.id);
    void queryClient.invalidateQueries({ queryKey: qk.inbox.all });
    void queryClient.invalidateQueries({ queryKey: qk.inboxCount });
    void navigate({ to: "/inbox", search: { item: item.id } });
  }
  // Not enough to name it yet (no studio, or no title): as in the Inbox, a
  // sync fills in what's missing.
  function copyFileName() {
    if (!suggestion) {
      if (canSync) setSyncing(true);
      return;
    }
    navigator.clipboard?.writeText(suggestion).then(
      () => toast({ title: "Filename copied", description: suggestion }),
      () => {},
    );
  }

  const facts = [
    seriesName ?? item.studio,
    seriesName != null && item.seasonNumber != null && item.episodeNumber != null
      ? `S${item.seasonNumber} · E${item.episodeNumber}`
      : null,
    item.releaseDate?.slice(0, 4),
    formatDuration(item.durationSeconds),
  ].filter(Boolean);

  // Where the video lives: its series, or else its first muse.
  const lead = item.performers[0];
  const trail: Breadcrumb[] = [
    ...(seriesName != null && item.seriesId != null
      ? [{ label: seriesName, to: "/series/$seriesId" as const, params: { seriesId: String(item.seriesId) } }]
      : lead
        ? [{ label: lead.name, to: "/performer/$performerId" as const, params: { performerId: String(lead.id) } }]
        : []),
    { label: item.title },
  ];

  function openMore(event: React.MouseEvent<HTMLButtonElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    setMenu({
      x: rect.left,
      y: rect.bottom + 6,
      entries: [
        { label: "Play next", icon: ListStart, onSelect: () => onQueue(true) },
        { label: "Add to queue", icon: ListEnd, onSelect: () => onQueue(false) },
        { label: "Contact sheet (g)", icon: LayoutGrid, onSelect: onOpenContactSheet },
        {
          label: item.watched ? "Mark as unwatched" : "Mark as watched",
          icon: item.watched ? EyeOff : Eye,
          disabled: watchedPending,
          onSelect: () => onToggleWatched(!item.watched),
        },
        {
          label: `Count one (${item.oCount} so far)`,
          icon: Droplets,
          onSelect: onCountO,
        },
        // Skip to the action, fixed by hand: shared by every profile.
        ...(onActionStartsHere ? [{ label: "Action starts here", icon: FastForward, onSelect: onActionStartsHere }] : []),
        ...(onClearActionStart ? [{ label: "Clear action start", icon: Undo2, onSelect: onClearActionStart }] : []),
        { separator: true },
        {
          label: pinned ? "Unpin from Hall of fame" : "Pin to Hall of fame as #1",
          icon: Trophy,
          checked: pinned,
          onSelect: () => onSetHallOfFamePin(pinned ? 0 : item.id),
        },
        // The library's own actions live in Edit details; on a phone, where
        // that can't open, they stay here.
        ...(isOwner && canEdit
          ? [{ separator: true as const }, { label: "Edit details", icon: Pencil, onSelect: onEdit }]
          : isOwner
            ? [{ separator: true as const }, ...adminEntries()]
            : []),
      ],
    });
  }

  /** Sync, file name, organised and Inbox: managing the library, not watching. */
  function adminEntries(): ContextMenuEntry[] {
    return [
      {
        label: suggestion
          ? "Copy filename"
          : canSync
            ? "Copy filename (sync first)"
            : "Copy filename (missing a studio or title)",
        icon: Copy,
        disabled: !suggestion && !canSync,
        onSelect: copyFileName,
      },
      ...(canSync
        ? [
            {
              label: item.stashdbSceneId ? "Re-sync with StashDB" : "Sync with StashDB",
              icon: DatabaseZap,
              checked: Boolean(item.stashdbSceneId),
              onSelect: () => setSyncing(true),
            },
          ]
        : []),
      {
        label: item.organisedAt === null ? "Mark organised" : "Mark not organised",
        icon: CircleCheck,
        checked: item.organisedAt !== null,
        disabled: organisedPending,
        onSelect: () => onToggleOrganised(item.organisedAt === null),
      },
      ...(isVideo ? [{ label: "Move back to Inbox", icon: Inbox, onSelect: () => void backToInbox() }] : []),
    ];
  }

  return (
    // The name on the left and what to do with it on the right, on one line;
    // the actions drop beneath the title once the two no longer fit.
    <section className="flex flex-wrap items-end justify-between gap-x-10 gap-y-5">
      <div className="min-w-0 flex-[1_1_24rem] space-y-3">
        <Breadcrumbs items={trail} />
        {facts.length > 0 && (
          <p className="sensitive text-sm font-medium text-muted-foreground">{facts.join(" · ")}</p>
        )}

        {editing ? (
          <EditableTitle
            itemId={item.id}
            title={item.title}
            className="cursor-text text-3xl font-bold leading-tight tracking-[-0.025em] hover:underline md:text-[2.5rem]"
          />
        ) : (
          <h1 className="sensitive text-3xl font-bold leading-[1.1] tracking-[-0.025em] text-balance md:text-[2.5rem]">
            {item.title}
          </h1>
        )}
        {editing && isOwner && (
          <div className="flex flex-wrap gap-2 pt-1">
            {adminEntries().map((entry) =>
              "separator" in entry ? null : (
                <button
                  key={entry.label}
                  type="button"
                  onClick={entry.onSelect}
                  disabled={entry.disabled}
                  className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border px-3 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
                >
                  {entry.icon && <entry.icon className="size-3.5" />}
                  {entry.label}
                </button>
              ),
            )}
          </div>
        )}
      </div>

      {isVideo && (
        // Full width and wrapping on a phone, where the buttons and the icon
        // pill don't fit on one line; its own width beside the title above.
        <div className="flex w-full min-w-0 flex-wrap items-center gap-2.5 md:w-auto md:shrink-0 md:pb-1">
          {!playing && (
            <>
              <button
                type="button"
                onClick={() => onStartPlaying(canResume ? item.lastPositionSeconds : 0)}
                title={canResume ? `Resume from ${formatTimestamp(item.lastPositionSeconds)}` : undefined}
                className="flex h-12 items-center gap-2 rounded-full bg-primary px-6 text-[15px] font-bold text-primary-foreground transition-colors hover:bg-primary/90"
              >
                <Play className="size-[18px] fill-current" />
                {canResume ? "Resume" : "Play"}
              </button>
              {canResume && (
                <button
                  type="button"
                  onClick={() => onStartPlaying(0)}
                  className="h-12 rounded-full bg-foreground/[0.07] px-5 text-[15px] font-semibold transition-colors hover:bg-foreground/[0.12]"
                >
                  Start over
                </button>
              )}
            </>
          )}

          <div className="flex h-12 items-center rounded-full bg-foreground/[0.07] px-0.5">
            <PillAction
              label={item.isFavorite ? "Remove from favourites" : "Favourite"}
              pressed={item.isFavorite}
              onClick={() => onToggleFavorite(!item.isFavorite)}
            >
              <Heart className={cn("size-[19px]", item.isFavorite && "fill-primary text-primary")} />
            </PillAction>
            <PillAction
              label={item.watchLaterAt ? "Remove from Watch Later" : "Watch later"}
              pressed={Boolean(item.watchLaterAt)}
              onClick={() => onToggleWatchLater(!item.watchLaterAt)}
            >
              <Clock className={cn("size-[19px]", item.watchLaterAt && "text-sky-400")} />
            </PillAction>
            <PillAction label="More actions" onClick={openMore}>
              <MoreHorizontal className="size-[19px]" />
            </PillAction>
          </div>
        </div>
      )}

      <ContextMenu state={menu} onClose={() => setMenu(null)} />
      {syncing && <SyncDialog item={item} onClose={() => setSyncing(false)} />}
    </section>
  );
}
