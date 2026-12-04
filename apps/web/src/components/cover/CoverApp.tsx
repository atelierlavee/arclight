// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useRef, useState } from "react";
import { LogOut } from "lucide-react";
import type { Disguise } from "@/lib/disguise";
import { useNeutralTab } from "@/lib/autoLock";
import { CalculatorCover } from "./CalculatorCover";
import { NotesCover } from "./NotesCover";
import { PhotosCover } from "./PhotosCover";
import { RecipesCover } from "./RecipesCover";
import { WeatherCover } from "./WeatherCover";

/**
 * What the decoy password opens on a device with a disguise: a small, real,
 * working app of the kind the disguise claims to be, and nothing else. It
 * is drawn instead of the library app, so no page of it ever loads and no
 * request about the library is made.
 *
 * Deliberately unlike Arc Light: light, plain, system font, no accent, no
 * film. What it keeps (notes typed, the weather city) is kept on the server,
 * so it reads the same wherever it is opened.
 */
/** How long the app's icon is held to bring back the lock screen. */
export const REVEAL_HOLD_MS = 3000;

export function CoverApp({
  disguise,
  person,
  onSignOut,
  onReveal,
}: {
  disguise: Disguise;
  /** The name on the account menu, as any app shows who is signed in. */
  person: { name: string; color: string };
  onSignOut: () => void;
  /**
   * After the panic key: holding the app's icon for three seconds brings
   * back the real lock screen, by mouse, finger or pen. Nothing on screen
   * says so, and nobody holds an icon that long by accident. Absent for the
   * decoy, which has nothing behind it.
   */
  onReveal?: () => void;
}) {
  // The tab says the disguise for as long as the cover is up (a notebook's
  // name when no disguise is set).
  useNeutralTab(true);
  const hold = useRef<ReturnType<typeof setTimeout> | null>(null);
  const release = () => {
    if (hold.current) clearTimeout(hold.current);
    hold.current = null;
  };
  const press = () => {
    if (!onReveal) return;
    release();
    hold.current = setTimeout(() => {
      hold.current = null;
      onReveal();
    }, REVEAL_HOLD_MS);
  };
  useEffect(() => release, []);
  // A light page, whatever the real app's theme: the cover is its own app.
  useEffect(() => {
    const root = document.documentElement;
    const previous = root.style.colorScheme;
    root.style.colorScheme = "light";
    return () => {
      root.style.colorScheme = previous;
    };
  }, []);

  return (
    <div className="flex min-h-dvh flex-col bg-zinc-50 font-[system-ui,-apple-system,Segoe_UI,Roboto,sans-serif] text-zinc-900">
      <header className="flex items-center gap-3 border-b border-zinc-200 bg-white px-4 py-3">
        <img
          src={disguise.icon}
          alt=""
          draggable={false}
          onPointerDown={press}
          onPointerUp={release}
          onPointerLeave={release}
          onPointerCancel={release}
          // A long press on a phone would otherwise open the image menu.
          onContextMenu={(event) => onReveal && event.preventDefault()}
          className="size-7 select-none [-webkit-touch-callout:none]"
        />
        <span className="flex-1 text-lg font-semibold">{disguise.name}</span>
        <AccountMenu person={person} onSignOut={onSignOut} />
      </header>
      <main className="flex min-h-0 flex-1 flex-col">
        {disguise.id === "calculator" ? (
          <CalculatorCover />
        ) : disguise.id === "photos" ? (
          <PhotosCover />
        ) : disguise.id === "recipes" ? (
          <RecipesCover />
        ) : disguise.id === "weather" ? (
          <WeatherCover />
        ) : (
          // Notes, and any custom name: a notebook is the most ordinary thing to be.
          <NotesCover />
        )}
      </main>
    </div>
  );
}

function AccountMenu({ person, onSignOut }: { person: { name: string; color: string }; onSignOut: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-label="Account"
        aria-expanded={open}
        className="flex size-8 items-center justify-center rounded-full text-sm font-semibold text-white"
        style={{ background: person.color }}
      >
        {person.name.slice(0, 1).toUpperCase()}
      </button>
      {open && (
        <div className="absolute right-0 top-10 z-10 w-48 rounded-lg border border-zinc-200 bg-white py-1 shadow-lg">
          <p className="truncate px-3 py-2 text-sm text-zinc-500">{person.name}</p>
          <button
            type="button"
            onClick={onSignOut}
            className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-zinc-100"
          >
            <LogOut className="size-4" /> Sign out
          </button>
        </div>
      )}
    </div>
  );
}
