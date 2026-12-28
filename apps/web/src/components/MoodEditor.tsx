// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Trash2, X } from "lucide-react";
import {
  createMood,
  deleteMood,
  fetchMoods,
  updateMood,
  type Mood,
  type MoodFields,
  type MoodsState,
} from "@/lib/tasteApi";
import { qk } from "@/lib/queryKeys";
import { useToast } from "@/lib/toast";
import { useFocusTrap } from "@/lib/useFocusTrap";
import { refreshAfterMood } from "@/lib/useMood";
import { cn } from "@/lib/utils";
import { Portal } from "./Portal";

type Tag = { id: number; name: string };

const inputClass =
  "min-h-8 rounded-md border border-border bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const iconButton =
  "rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-30";

async function fetchTags(): Promise<{ tags: Tag[] }> {
  const res = await fetch("/api/tags");
  if (!res.ok) throw new Error(`Request failed: ${res.status}`);
  return res.json() as Promise<{ tags: Tag[] }>;
}

/**
 * The mood editor (lib/tasteApi.ts): rename, reorder or delete a mood,
 * choose its tags and an optional length limit, and add new ones. Each
 * change is saved as it is made, and the picks follow it.
 */
export function MoodEditor({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { data } = useQuery({ queryKey: qk.taste.moods, queryFn: fetchMoods });
  // The same list the filters offer tags from.
  const { data: tagData } = useQuery({ queryKey: qk.tags, queryFn: fetchTags });
  const [newName, setNewName] = useState("");
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  useFocusTrap(dialogRef);

  useEffect(() => {
    closeRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const saved = (state: MoodsState) => refreshAfterMood(queryClient, state);
  const failed = (err: unknown) =>
    toast({ title: "Couldn't save the mood", description: err instanceof Error ? err.message : undefined, variant: "error" });
  const update = useMutation({
    mutationFn: ({ id, fields }: { id: number; fields: MoodFields }) => updateMood(id, fields),
    onSuccess: saved,
    onError: failed,
  });
  const remove = useMutation({ mutationFn: deleteMood, onSuccess: saved, onError: failed });
  const create = useMutation({
    mutationFn: (name: string) => createMood({ name }),
    onSuccess: (state) => {
      setNewName("");
      saved(state);
    },
    onError: failed,
  });

  const moods = data?.moods ?? [];
  return (
    <Portal>
      <div
        className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
      >
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-label="Edit moods"
          className="animate-soft-pop flex max-h-[85vh] w-full max-w-lg flex-col gap-4 rounded-lg border border-border bg-card p-4 shadow-2xl"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">Edit moods</h2>
            <button ref={closeRef} type="button" onClick={onClose} aria-label="Close" className={iconButton}>
              <X className="size-4" />
            </button>
          </div>
          <p className="text-xs text-muted-foreground">
            A mood picks videos with its tags, and learns from what you watch while it&rsquo;s on. It lasts until 6 am.
          </p>

          <ul className="-mr-2 flex-1 space-y-3 overflow-y-auto pr-2">
            {moods.map((mood, index) => (
              <MoodRow
                key={mood.id}
                mood={mood}
                tags={tagData?.tags ?? []}
                first={index === 0}
                last={index === moods.length - 1}
                busy={update.isPending || remove.isPending}
                onSave={(fields) => update.mutate({ id: mood.id, fields })}
                onMove={(by) => update.mutate({ id: mood.id, fields: { position: index + by } })}
                onDelete={() => remove.mutate(mood.id)}
              />
            ))}
          </ul>

          <form
            className="flex gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (newName.trim()) create.mutate(newName.trim());
            }}
          >
            <input
              value={newName}
              onChange={(event) => setNewName(event.target.value)}
              placeholder="New mood"
              aria-label="New mood name"
              maxLength={40}
              className={cn(inputClass, "flex-1")}
            />
            <button
              type="submit"
              disabled={!newName.trim() || create.isPending}
              className="rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground disabled:opacity-50"
            >
              Add mood
            </button>
          </form>
        </div>
      </div>
    </Portal>
  );
}

function MoodRow({
  mood,
  tags,
  first,
  last,
  busy,
  onSave,
  onMove,
  onDelete,
}: {
  mood: Mood;
  tags: Tag[];
  first: boolean;
  last: boolean;
  busy: boolean;
  onSave: (fields: MoodFields) => void;
  onMove: (by: number) => void;
  onDelete: () => void;
}) {
  const [name, setName] = useState(mood.name);
  const [minutes, setMinutes] = useState(mood.maxMinutes?.toString() ?? "");
  const [tagInput, setTagInput] = useState("");
  const [confirming, setConfirming] = useState(false);
  useEffect(() => setName(mood.name), [mood.name]);
  useEffect(() => setMinutes(mood.maxMinutes?.toString() ?? ""), [mood.maxMinutes]);

  const listId = `mood-tags-${mood.id}`;
  const chosen = new Set(mood.tags.map((t) => t.id));
  const saveName = () => {
    const trimmed = name.trim();
    if (!trimmed) setName(mood.name);
    else if (trimmed !== mood.name) onSave({ name: trimmed });
  };
  const saveMinutes = () => {
    const value = minutes.trim() === "" ? null : Math.round(Number(minutes));
    if (value !== null && !(value >= 1 && value <= 600)) {
      setMinutes(mood.maxMinutes?.toString() ?? "");
      return;
    }
    if (value !== mood.maxMinutes) onSave({ maxMinutes: value });
  };
  const addTag = (text: string) => {
    const tag = tags.find((t) => t.name.toLowerCase() === text.trim().toLowerCase());
    if (!tag || chosen.has(tag.id)) return false;
    onSave({ tagIds: [...mood.tags.map((t) => t.id), tag.id] });
    setTagInput("");
    return true;
  };

  return (
    <li className="space-y-2 rounded-md border border-border p-3">
      <div className="flex items-center gap-1.5">
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          onBlur={saveName}
          onKeyDown={(event) => event.key === "Enter" && (event.currentTarget as HTMLInputElement).blur()}
          aria-label="Mood name"
          maxLength={40}
          className={cn(inputClass, "min-w-0 flex-1 font-medium")}
        />
        <button type="button" aria-label={`Move ${mood.name} up`} disabled={first || busy} onClick={() => onMove(-1)} className={iconButton}>
          <ArrowUp className="size-4" />
        </button>
        <button type="button" aria-label={`Move ${mood.name} down`} disabled={last || busy} onClick={() => onMove(1)} className={iconButton}>
          <ArrowDown className="size-4" />
        </button>
        {confirming ? (
          <span className="flex items-center gap-1 text-xs">
            <button type="button" disabled={busy} onClick={onDelete} className="font-semibold text-destructive">
              Delete
            </button>
            <button type="button" onClick={() => setConfirming(false)} className="text-muted-foreground">
              Cancel
            </button>
          </span>
        ) : (
          <button type="button" aria-label={`Delete ${mood.name}`} onClick={() => setConfirming(true)} className={iconButton}>
            <Trash2 className="size-4" />
          </button>
        )}
      </div>

      <ul className="flex flex-wrap gap-1.5" aria-label={`Tags for ${mood.name}`}>
        {mood.tags.map((tag) => (
          <li key={tag.id} className="sensitive flex items-center gap-1 rounded-full bg-secondary px-2.5 py-0.5 text-xs">
            {tag.name}
            <button
              type="button"
              aria-label={`Remove ${tag.name}`}
              onClick={() => onSave({ tagIds: mood.tags.filter((t) => t.id !== tag.id).map((t) => t.id) })}
              className="text-muted-foreground hover:text-foreground"
            >
              <X className="size-3" />
            </button>
          </li>
        ))}
        {mood.tags.length === 0 && <li className="text-xs text-muted-foreground">No tags yet</li>}
      </ul>

      <div className="flex flex-wrap items-center gap-2">
        <input
          value={tagInput}
          list={listId}
          onChange={(event) => {
            setTagInput(event.target.value);
            // Picking from the list fills in a whole name: add it straight
            // away. Typing doesn't, or "Rough" would be added on the way to
            // typing "Rough Sex".
            const kind = (event.nativeEvent as InputEvent).inputType;
            if (!kind || kind === "insertReplacementText") addTag(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              addTag(tagInput);
            }
          }}
          placeholder="Add a tag"
          aria-label={`Add a tag to ${mood.name}`}
          className={cn(inputClass, "min-w-0 flex-1")}
        />
        <datalist id={listId}>
          {tags
            .filter((t) => !chosen.has(t.id))
            .map((t) => (
              <option key={t.id} value={t.name} />
            ))}
        </datalist>
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
          Up to
          <input
            value={minutes}
            onChange={(event) => setMinutes(event.target.value.replace(/[^0-9]/g, ""))}
            onBlur={saveMinutes}
            onKeyDown={(event) => event.key === "Enter" && (event.currentTarget as HTMLInputElement).blur()}
            inputMode="numeric"
            placeholder="any"
            aria-label={`Longest video for ${mood.name}, in minutes`}
            className={cn(inputClass, "w-14 text-center")}
          />
          min
        </label>
      </div>
    </li>
  );
}
