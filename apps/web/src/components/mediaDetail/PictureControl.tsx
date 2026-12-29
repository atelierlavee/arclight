// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useRef } from "react";
import { Contrast, Droplet, SunMedium, type LucideIcon } from "lucide-react";
import { PICTURE_DEFAULT, PICTURE_RANGE, isDefaultPicture, type Picture } from "@/lib/playerPrefs";
import { cn } from "@/lib/utils";
import { Switch } from "@/components/SettingsSection";

/** One-tap looks for the usual problems; the sliders fine-tune from there. */
const PRESETS: { label: string; picture: Picture }[] = [
  { label: "Original", picture: PICTURE_DEFAULT },
  { label: "Brighter", picture: { brightness: 120, contrast: 105, saturation: 100 } },
  { label: "Punchy", picture: { brightness: 100, contrast: 120, saturation: 110 } },
  { label: "Vivid", picture: { brightness: 100, contrast: 105, saturation: 130 } },
];

const SLIDERS: { key: keyof Picture; label: string; icon: LucideIcon }[] = [
  { key: "brightness", label: "Brightness", icon: SunMedium },
  { key: "contrast", label: "Contrast", icon: Contrast },
  { key: "saturation", label: "Colour", icon: Droplet },
];

const samePicture = (a: Picture, b: Picture) =>
  a.brightness === b.brightness && a.contrast === b.contrast && a.saturation === b.saturation;

/**
 * The player's picture button and its panel. The button turns solid while
 * the video has its own picture, like the subtitles pill does when they're on.
 */
export function PictureControl({
  picture,
  open,
  onToggle,
  onChange,
  hideLogo,
  sharpen,
}: {
  picture: Picture;
  open: boolean;
  onToggle: () => void;
  onChange: (change: Partial<Picture>) => void;
  /** Hide logo for this video; left out when no watermark was found or it isn't this profile's to change. */
  hideLogo?: { on: boolean; onChange: (on: boolean) => void };
  /** Sharpen, which is for every video rather than this one; `onCompare` only while it's drawing. */
  sharpen?: { on: boolean; note: string; onChange: (on: boolean) => void; onCompare?: (comparing: boolean) => void };
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const adjusted = !isDefaultPicture(picture);

  // A tap anywhere else puts the panel away, so it never sits over the video.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) onToggle();
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open, onToggle]);

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={onToggle}
        aria-label={adjusted ? "Picture (adjusted)" : "Picture"}
        aria-expanded={open}
        title="Picture"
        className={cn(
          "flex size-9 items-center justify-center rounded-full backdrop-blur-sm transition-colors",
          adjusted ? "bg-white text-black hover:bg-white/90" : "bg-black/60 hover:bg-black/80",
        )}
      >
        <SunMedium className="size-4" />
      </button>

      {open && (
        <div className="absolute left-0 top-11 z-20 w-72 rounded-2xl border border-white/10 bg-neutral-950/85 p-4 text-white shadow-[0_20px_50px_-12px_rgba(0,0,0,0.8)] backdrop-blur-xl">
          <p className="text-sm font-semibold">Picture</p>
          <p className="mt-0.5 text-[11px] text-white/50">For this video only. The file isn't changed.</p>

          <div className="mt-3 grid grid-cols-4 gap-1 rounded-full bg-white/[0.07] p-1">
            {PRESETS.map((preset) => {
              const active = samePicture(picture, preset.picture);
              return (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => onChange(preset.picture)}
                  aria-pressed={active}
                  className={cn(
                    "rounded-full py-1 text-[11px] font-medium transition-colors",
                    active ? "bg-white text-black" : "text-white/70 hover:bg-white/10 hover:text-white",
                  )}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          <div className="mt-4 space-y-4">
            {SLIDERS.map(({ key, label, icon: Icon }) => (
              <PictureSlider
                key={key}
                {...PICTURE_RANGE[key]}
                label={label}
                icon={Icon}
                value={picture[key]}
                onChange={(value) => onChange({ [key]: value })}
              />
            ))}
          </div>

          {hideLogo && (
            <div className="mt-4 flex items-center gap-3 border-t border-white/10 pt-3">
              <label htmlFor="picture-hide-logo" className="flex-1">
                <span className="block text-xs">Hide logo</span>
                <span className="block text-[11px] text-white/50">Crops off the strip with the studio's watermark.</span>
              </label>
              <Switch id="picture-hide-logo" checked={hideLogo.on} onChange={hideLogo.onChange} />
            </div>
          )}

          {sharpen && (
            <div className="mt-4 border-t border-white/10 pt-3">
              <div className="flex items-center gap-3">
                <label htmlFor="picture-sharpen" className="flex-1">
                  <span className="block text-xs">Sharpen low-res videos</span>
                  <span className="block text-[11px] text-white/50">{sharpen.note}</span>
                </label>
                <Switch id="picture-sharpen" checked={sharpen.on} onChange={sharpen.onChange} />
              </div>
              {sharpen.onCompare && <CompareButton onCompare={sharpen.onCompare} />}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Shows the original for as long as it's held, by mouse, finger or key. */
function CompareButton({ onCompare }: { onCompare: (comparing: boolean) => void }) {
  const end = () => onCompare(false);
  // Closing the panel mid-hold lets go too.
  const endRef = useRef(end);
  useEffect(() => {
    endRef.current = end;
  });
  useEffect(() => () => endRef.current(), []);
  return (
    <button
      type="button"
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture?.(event.pointerId);
        onCompare(true);
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onKeyDown={(event) => {
        if (event.key !== " " && event.key !== "Enter") return;
        // Space would play or pause the video.
        event.preventDefault();
        event.stopPropagation();
        onCompare(true);
      }}
      onKeyUp={end}
      onBlur={end}
      className="mt-2 w-full select-none rounded-full bg-white/[0.07] py-1.5 text-[11px] font-medium text-white/80 transition-colors hover:bg-white/15"
    >
      Hold to compare with the original
    </button>
  );
}

/**
 * A slider centred on the file as it is: the bar grows left or right from
 * the middle mark, and the readout says how far from normal it is.
 * Double-click puts it back.
 */
function PictureSlider({
  min,
  max,
  label,
  icon: Icon,
  value,
  onChange,
}: {
  min: number;
  max: number;
  label: string;
  icon: LucideIcon;
  value: number;
  onChange: (value: number) => void;
}) {
  const span = max - min;
  const position = ((value - min) / span) * 100;
  const centre = ((100 - min) / span) * 100;
  const offset = value - 100;

  return (
    <label className="block">
      <span className="flex items-center gap-2 text-xs">
        <Icon className="size-3.5 text-white/60" />
        <span className="flex-1">{label}</span>
        <span className={cn("tabular-nums", offset === 0 ? "text-white/40" : "text-white")}>
          {offset === 0
            ? "Normal"
            : value === 0 && label === "Colour"
              ? "Black & white"
              : `${offset > 0 ? "+" : "−"}${Math.abs(offset)}`}
        </span>
      </span>
      <span className="relative mt-2 block h-4">
        <span className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-white/15" />
        <span
          className="absolute top-1/2 h-1 -translate-y-1/2 rounded-full bg-white"
          style={{ left: `${Math.min(centre, position)}%`, width: `${Math.abs(position - centre)}%` }}
        />
        <span
          className="absolute top-1/2 h-2.5 w-px -translate-y-1/2 bg-white/40"
          style={{ left: `${centre}%` }}
        />
        <input
          type="range"
          min={min}
          max={max}
          step={5}
          value={value}
          onChange={(event) => onChange(Number(event.target.value))}
          onDoubleClick={() => onChange(100)}
          aria-label={label}
          className={cn(
            "absolute inset-0 h-4 w-full cursor-pointer appearance-none bg-transparent",
            "[&::-webkit-slider-thumb]:size-3.5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-white [&::-webkit-slider-thumb]:shadow-[0_1px_4px_rgba(0,0,0,0.6)]",
            "[&::-moz-range-thumb]:size-3.5 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-white",
            "[&::-moz-range-track]:bg-transparent focus-visible:outline-none focus-visible:[&::-webkit-slider-thumb]:ring-2 focus-visible:[&::-webkit-slider-thumb]:ring-white/50",
          )}
        />
      </span>
    </label>
  );
}
