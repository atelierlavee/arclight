// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { saveCover, useCoverData, type CoverNote as Note } from "./coverStorage";

const day = 86_400_000;
/** What an ordinary notebook has in it, so the first look isn't an empty app. */
const STARTER = (): Note[] => [
  { id: "a", title: "Groceries", body: "Milk\nEggs\nSpinach\nRice\nCoffee beans\nDish soap", updated: Date.now() - 2 * day },
  { id: "b", title: "Car service", body: "Book for next month.\nAsk about the brake noise.\nTyre pressure light came on twice.", updated: Date.now() - 9 * day },
  { id: "c", title: "Gift ideas", body: "Mum: cookbook, scarf\nRavi: headphones?\nAnniversary: dinner at the place near the lake", updated: Date.now() - 23 * day },
  { id: "d", title: "Wifi", body: "Ask landlord to restart the router on the 2nd floor.", updated: Date.now() - 41 * day },
];

/** A working notebook, kept on the server so it reads the same on every device. */
export function NotesCover() {
  const { data, isPending } = useCoverData();
  if (isPending) return <Loader2 className="m-auto size-5 animate-spin text-zinc-400" />;
  return <Notebook initial={data?.notes ?? STARTER()} />;
}

/** Saved a moment after typing stops, not on every key. */
const SAVE_AFTER_MS = 600;

function Notebook({ initial }: { initial: Note[] }) {
  const queryClient = useQueryClient();
  const [notes, setNotesState] = useState<Note[]>(initial);
  const [openId, setOpenId] = useState<string | null>(() => initial[0]?.id ?? null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<Note[] | null>(null);
  const flush = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (pending.current) void saveCover({ notes: pending.current }, queryClient);
    pending.current = null;
  };
  // Whatever was typed last is saved on the way out, too.
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
      if (pending.current) void saveCover({ notes: pending.current }, queryClient);
    },
    [queryClient],
  );
  const setNotes = (next: Note[]) => {
    setNotesState(next);
    pending.current = next;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(flush, SAVE_AFTER_MS);
  };
  const open = notes.find((note) => note.id === openId) ?? null;
  const sorted = [...notes].sort((a, b) => b.updated - a.updated);

  const update = (patch: Partial<Note>) =>
    open && setNotes(notes.map((note) => (note.id === open.id ? { ...note, ...patch, updated: Date.now() } : note)));
  const add = () => {
    const note = { id: crypto.randomUUID(), title: "", body: "", updated: Date.now() };
    setNotes([note, ...notes]);
    setOpenId(note.id);
  };
  const remove = () => {
    if (!open) return;
    const rest = notes.filter((note) => note.id !== open.id);
    setNotes(rest);
    setOpenId(rest[0]?.id ?? null);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col md:flex-row">
      <aside className="border-b border-zinc-200 bg-white md:w-72 md:border-b-0 md:border-r">
        <div className="flex items-center justify-between px-4 py-3">
          <span className="text-sm font-medium text-zinc-500">{notes.length} notes</span>
          <button type="button" onClick={add} aria-label="New note" className="rounded-md p-1.5 text-amber-600 hover:bg-amber-50">
            <Plus className="size-5" />
          </button>
        </div>
        <ul className="max-h-48 overflow-y-auto md:max-h-none">
          {sorted.map((note) => (
            <li key={note.id}>
              <button
                type="button"
                onClick={() => setOpenId(note.id)}
                className={cn("block w-full px-4 py-2.5 text-left", note.id === openId ? "bg-amber-100" : "hover:bg-zinc-50")}
              >
                <span className="block truncate text-sm font-semibold">{note.title || "New note"}</span>
                <span className="block truncate text-xs text-zinc-500">
                  {new Date(note.updated).toLocaleDateString()} · {note.body.split("\n")[0] || "No text"}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </aside>
      <section className="flex min-h-[50vh] flex-1 flex-col bg-white">
        {open ? (
          <>
            <div className="flex items-center gap-2 border-b border-zinc-100 px-5 py-2">
              <input
                value={open.title}
                onChange={(event) => update({ title: event.target.value })}
                placeholder="Title"
                aria-label="Title"
                className="flex-1 bg-transparent py-1 text-xl font-semibold outline-none"
              />
              <button type="button" onClick={remove} aria-label="Delete note" className="rounded-md p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700">
                <Trash2 className="size-4" />
              </button>
            </div>
            <textarea
              value={open.body}
              onChange={(event) => update({ body: event.target.value })}
              aria-label="Note"
              className="flex-1 resize-none bg-transparent px-5 py-4 text-[15px] leading-relaxed outline-none"
            />
          </>
        ) : (
          <p className="m-auto text-sm text-zinc-400">No notes</p>
        )}
      </section>
    </div>
  );
}
