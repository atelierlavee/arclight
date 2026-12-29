// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import {
  Cast,
  Captions,
  ChevronRight,
  Droplets,
  FastForward,
  Flame,
  Gauge,
  LayoutGrid,
  Lightbulb,
  MonitorPlay,
  PictureInPicture2,
  RotateCcw,
  RotateCw,
  ScanSearch,
} from "lucide-react";
import { PLAYBACK_RATES, SKIP_OPTIONS, type Picture } from "@/lib/playerPrefs";
import { PictureControl } from "./PictureControl";
import { cn } from "@/lib/utils";

/**
 * The row of buttons over the top-left of the frame during real playback.
 *
 * Sits above the native control bar rather than replacing it — the browser's
 * scrubber and fullscreen already work, these are only the pieces it doesn't
 * offer.
 */
export function PlayerControls({
  visible,
  mini,
  cinema,
  discreet,
  ambient,
  skipSeconds,
  rate,
  showRates,
  showSkipOptions,
  castAvailable,
  casting,
  pipSupported,
  hasNextQueued,
  onSkip,
  onToggleRates,
  onApplyRate,
  onToggleSkipOptions,
  onApplySkipSeconds,
  picture,
  showPicture,
  onTogglePicture,
  onChangePicture,
  hideLogo,
  sharpen,
  onFire,
  oCount,
  onCountO,
  subtitleLabel,
  hasSubtitles,
  onCycleSubtitles,
  onOpenContactSheet,
  onSimilarMoments,
  cutControls,
  onCast,
  onTogglePictureInPicture,
  onToggleAmbient,
  onPlayNext,
  onToggleCinema,
}: {
  visible: boolean;
  mini: boolean;
  cinema: boolean;
  discreet: boolean;
  ambient: boolean;
  skipSeconds: number;
  rate: number;
  showRates: boolean;
  showSkipOptions: boolean;
  castAvailable: boolean;
  casting: boolean;
  pipSupported: boolean;
  hasNextQueued: boolean;
  onSkip: (seconds: number) => void;
  onToggleRates: () => void;
  onApplyRate: (rate: number) => void;
  onToggleSkipOptions: () => void;
  onApplySkipSeconds: (seconds: number) => void;
  /** The video's own picture; the control is left out when not given. */
  picture?: Picture;
  showPicture?: boolean;
  onTogglePicture?: () => void;
  onChangePicture?: (change: Partial<Picture>) => void;
  /** The Picture panel's Hide logo switch, when this video has a watermark to crop. */
  hideLogo?: { on: boolean; onChange: (on: boolean) => void };
  /** The Picture panel's Sharpen switch. */
  sharpen?: React.ComponentProps<typeof PictureControl>["sharpen"];
  /** The fire button; the control is left out when not given. */
  onFire?: () => void;
  /** The current profile's count for this item. */
  oCount: number;
  onCountO: () => void;
  /** The showing track's name, or null when subtitles are off. */
  subtitleLabel: string | null;
  /** Whether the video has any subtitle files beside it. */
  hasSubtitles: boolean;
  onCycleSubtitles: () => void;
  onOpenContactSheet: () => void;
  /** More like this moment; left out when visual search is off. */
  onSimilarMoments?: () => void;
  /** Your cut's scissors and version choice; left out while casting. */
  cutControls?: React.ReactNode;
  onCast: () => void;
  onTogglePictureInPicture: () => void;
  onToggleAmbient: () => void;
  onPlayNext: () => void;
  onToggleCinema: () => void;
}) {
  return (
    <div
      className={cn(
        // The wrapper never takes a tap itself, only its buttons
        // do: wrapped onto two rows on a phone, its box covers the
        // top half of the frame, and the gaps between buttons are
        // where the double-tap-to-skip zones have to be reachable.
        "pointer-events-none absolute left-4 top-4 flex max-w-[calc(100%-2rem)] flex-wrap items-center gap-2 text-white transition-opacity duration-300",
        visible
          ? "opacity-100 [&>*]:pointer-events-auto"
          : "opacity-0",
      )}
    >
      <button
        type="button"
        onClick={() => onSkip(-skipSeconds)}
        aria-label={`Back ${skipSeconds} seconds`}
        title={`Back ${skipSeconds}s (←)`}
        className="flex size-9 items-center justify-center rounded-full bg-black/60 backdrop-blur-sm transition-colors hover:bg-black/80"
      >
        <RotateCcw className="size-4" />
      </button>
      <button
        type="button"
        onClick={() => onSkip(skipSeconds)}
        aria-label={`Forward ${skipSeconds} seconds`}
        title={`Forward ${skipSeconds}s (→)`}
        className="flex size-9 items-center justify-center rounded-full bg-black/60 backdrop-blur-sm transition-colors hover:bg-black/80"
      >
        <RotateCw className="size-4" />
      </button>

      <div className="relative">
        <button
          type="button"
          onClick={onToggleRates}
          aria-label="Playback speed"
          aria-expanded={showRates}
          title="Playback speed"
          className="flex h-9 items-center gap-1.5 rounded-full bg-black/60 px-3 text-xs font-medium backdrop-blur-sm transition-colors hover:bg-black/80"
        >
          <Gauge className="size-4" />
          {rate}×
        </button>
        {showRates && (
          <div className="absolute left-0 top-11 z-10 flex flex-col overflow-hidden rounded-md bg-black/90 py-1 backdrop-blur-sm">
            {PLAYBACK_RATES.map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => onApplyRate(option)}
                className={cn(
                  "px-4 py-1.5 text-left text-xs transition-colors hover:bg-white/15",
                  option === rate && "font-semibold text-white",
                )}
              >
                {option}×
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="relative">
        <button
          type="button"
          onClick={onToggleSkipOptions}
          aria-label="Skip interval"
          aria-expanded={showSkipOptions}
          title="Skip interval"
          className="flex h-9 items-center gap-1.5 rounded-full bg-black/60 px-3 text-xs font-medium backdrop-blur-sm transition-colors hover:bg-black/80"
        >
          <FastForward className="size-4" />
          {skipSeconds}s
        </button>
        {showSkipOptions && (
          <div className="absolute left-0 top-11 z-10 flex flex-col overflow-hidden rounded-md bg-black/90 py-1 backdrop-blur-sm">
            {SKIP_OPTIONS.map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => onApplySkipSeconds(option)}
                className={cn(
                  "px-4 py-1.5 text-left text-xs transition-colors hover:bg-white/15",
                  option === skipSeconds && "font-semibold text-white",
                )}
              >
                {option}s
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Left out while casting: the TV draws the picture itself. */}
      {picture && onTogglePicture && onChangePicture && !casting && (
        <PictureControl
          picture={picture}
          open={!!showPicture}
          onToggle={onTogglePicture}
          onChange={onChangePicture}
          hideLogo={hideLogo}
          sharpen={sharpen}
        />
      )}

      {onFire && (
        <button
          type="button"
          onClick={onFire}
          aria-label="Mark this moment hot"
          title="Mark this moment hot (x)"
          className="flex size-9 items-center justify-center rounded-full bg-black/60 backdrop-blur-sm transition-colors hover:bg-black/80"
        >
          <Flame className="size-4 text-orange-400" />
        </button>
      )}
      <button
        type="button"
        onClick={onCountO}
        aria-label={`Count one (${oCount} so far)`}
        title="Count one (o)"
        className="flex h-9 items-center gap-1.5 rounded-full bg-black/60 px-3 text-xs backdrop-blur-sm transition-colors hover:bg-black/80"
      >
        <Droplets className="size-4" />
        {oCount > 0 && <span className="tabular-nums">{oCount}</span>}
      </button>
      <button
        type="button"
        onClick={onOpenContactSheet}
        aria-label="Contact sheet"
        title="Contact sheet (g)"
        className="flex size-9 items-center justify-center rounded-full bg-black/60 backdrop-blur-sm transition-colors hover:bg-black/80"
      >
        <LayoutGrid className="size-4" />
      </button>
      {onSimilarMoments && (
        <button
          type="button"
          onClick={onSimilarMoments}
          aria-label="More like this moment"
          title="More like this moment (v)"
          className="flex size-9 items-center justify-center rounded-full bg-black/60 backdrop-blur-sm transition-colors hover:bg-black/80"
        >
          <ScanSearch className="size-4" />
        </button>
      )}
      {cutControls}
      {/* Only when there is a file beside the video to show. */}
      {hasSubtitles && (
        <button
          type="button"
          onClick={onCycleSubtitles}
          aria-pressed={subtitleLabel !== null}
          aria-label={subtitleLabel ? `Subtitles: ${subtitleLabel}` : "Subtitles off"}
          title={subtitleLabel ? `Subtitles: ${subtitleLabel} (s)` : "Turn subtitles on (s)"}
          className={cn(
            "flex h-9 items-center gap-1.5 rounded-full px-3 text-xs backdrop-blur-sm transition-colors",
            subtitleLabel
              ? "bg-white text-black hover:bg-white/90"
              : "bg-black/60 hover:bg-black/80",
          )}
        >
          <Captions className="size-4" />
          {subtitleLabel}
        </button>
      )}
      {/* Only once the browser has found a device to cast to, so a
          house with no TV on the network never sees it. */}
      {castAvailable && (
        <button
          type="button"
          onClick={onCast}
          aria-label={casting ? "Casting — choose a device" : "Cast to a TV"}
          title={casting ? "Casting" : "Cast to a TV"}
          className={cn(
            "flex h-9 items-center gap-1.5 rounded-full px-3 text-xs backdrop-blur-sm transition-colors",
            casting
              ? "bg-white text-black hover:bg-white/90"
              : "bg-black/60 hover:bg-black/80",
          )}
        >
          <Cast className="size-4" />
          {casting ? "Casting" : "Cast"}
        </button>
      )}
      {pipSupported && (
        <button
          type="button"
          onClick={onTogglePictureInPicture}
          aria-label="Picture in picture"
          title="Picture in picture (i)"
          className="flex size-9 items-center justify-center rounded-full bg-black/60 backdrop-blur-sm transition-colors hover:bg-black/80"
        >
          <PictureInPicture2 className="size-4" />
        </button>
      )}
      {!mini && !cinema && !discreet && (
        <button
          type="button"
          onClick={onToggleAmbient}
          aria-pressed={ambient}
          aria-label="Ambient light"
          title={ambient ? "Turn off ambient light" : "Turn on ambient light"}
          className={cn(
            "flex size-9 items-center justify-center rounded-full backdrop-blur-sm transition-colors",
            ambient ? "bg-white/25 hover:bg-white/35" : "bg-black/60 hover:bg-black/80",
          )}
        >
          <Lightbulb className={cn("size-4", ambient && "fill-current")} />
        </button>
      )}
      {mini && hasNextQueued && (
        <button
          type="button"
          onClick={onPlayNext}
          aria-label="Play next queued video"
          title="Play next queued video"
          className="flex h-9 items-center gap-1.5 rounded-full bg-black/60 px-3 text-xs backdrop-blur-sm transition-colors hover:bg-black/80"
        >
          Next <ChevronRight className="size-4" />
        </button>
      )}
      {!mini && (
        <button
          type="button"
          onClick={onToggleCinema}
          aria-label={
            cinema ? "Exit Cinema Mode" : "Enter Cinema Mode"
          }
          title={cinema ? "Exit Cinema Mode" : "Cinema Mode (c)"}
          className="flex h-9 items-center gap-1.5 rounded-full bg-black/60 px-3 text-xs backdrop-blur-sm transition-colors hover:bg-black/80"
        >
          <MonitorPlay className="size-4" />
          {cinema ? "Exit" : "Cinema"}
        </button>
      )}
    </div>
  );
}
