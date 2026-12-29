// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Pencil, Trash2, X } from "lucide-react";
import {
  addMemory,
  deleteMemory,
  fetchAiStatus,
  fetchMemories,
  MAX_MEMORY_CHARS,
  updateMemory,
  type AskMemory,
} from "@/lib/aiApi";
import { qk } from "@/lib/queryKeys";
import { SettingsSection, settingsInputClass } from "./SettingsSection";

const iconButton = "rounded p-1.5 text-muted-foreground transition-colors hover:text-foreground disabled:opacity-40";

/**
 * What Ask remembers about this profile: the lines saved from a chat, and
 * the place to add, change or delete them. Only shown when Ask is offered,
 * so never to the decoy.
 */
export function AskMemorySettingsSection() {
  const queryClient = useQueryClient();
  const { data: status } = useQuery({ queryKey: qk.ai.status, queryFn: fetchAiStatus, staleTime: 60_000 });
  const { data } = useQuery({ queryKey: qk.ai.memories, queryFn: fetchMemories, enabled: status?.ask === true });
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState<AskMemory | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  const change = useMutation({
    mutationFn: (run: () => Promise<unknown>) => run(),
    onSettled: () => queryClient.invalidateQueries({ queryKey: qk.ai.memories }),
  });

  if (!status?.ask) return null;
  const memories = data?.memories ?? [];
  const full = data !== undefined && memories.length >= data.max;

  return (
    <SettingsSection
      title="What Ask remembers"
      description="Short lines about you that Ask reads with every question. Say “remember that…” in Ask, or add one here. Only this profile's, and included in backups."
      action={data && <span className="text-xs text-muted-foreground">{memories.length} of {data.max}</span>}
    >
      {memories.length > 0 && (
        <ul className="space-y-1">
          {memories.map((memory) => (
            <li key={memory.id} className="flex items-center gap-1 rounded-md border border-border px-3 py-1.5 text-sm">
              {editing?.id === memory.id ? (
                <form
                  className="flex min-w-0 flex-1 items-center gap-1"
                  onSubmit={(event) => {
                    event.preventDefault();
                    change.mutate(() => updateMemory(editing.id, editing.text), { onSuccess: () => setEditing(null) });
                  }}
                >
                  <input
                    autoFocus
                    aria-label="Memory"
                    value={editing.text}
                    maxLength={MAX_MEMORY_CHARS}
                    onChange={(event) => setEditing({ ...editing, text: event.target.value })}
                    className="min-w-0 flex-1 bg-transparent outline-none"
                  />
                  <button type="submit" aria-label="Save" disabled={!editing.text.trim() || change.isPending} className={iconButton}>
                    <Check className="size-4" />
                  </button>
                  <button type="button" aria-label="Cancel" onClick={() => setEditing(null)} className={iconButton}>
                    <X className="size-4" />
                  </button>
                </form>
              ) : (
                <>
                  <span className="min-w-0 flex-1 break-words">{memory.text}</span>
                  <button type="button" aria-label={`Edit: ${memory.text}`} onClick={() => setEditing(memory)} className={iconButton}>
                    <Pencil className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete: ${memory.text}`}
                    disabled={change.isPending}
                    onClick={() => change.mutate(() => deleteMemory(memory.id))}
                    className={iconButton}
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}

      {full ? (
        <p className="text-xs text-muted-foreground">The list is full. Delete one to make room.</p>
      ) : (
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            change.mutate(() => addMemory(draft), { onSuccess: () => setDraft("") });
          }}
        >
          <input
            aria-label="Something to remember"
            value={draft}
            maxLength={MAX_MEMORY_CHARS}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="I don't like long intros"
            className={settingsInputClass}
          />
          <button
            type="submit"
            disabled={!draft.trim() || change.isPending}
            className="shrink-0 rounded-md bg-foreground px-4 text-sm font-semibold text-background disabled:opacity-50"
          >
            Add
          </button>
        </form>
      )}
      {change.isError && <p className="text-sm text-destructive">{change.error.message}</p>}

      {memories.length > 1 &&
        (confirmClear ? (
          <p className="flex gap-3 text-xs">
            Delete everything Ask remembers?
            <button
              type="button"
              className="font-semibold text-destructive"
              onClick={() => change.mutate(() => deleteMemory(null), { onSuccess: () => setConfirmClear(false) })}
            >
              Clear all
            </button>
            <button type="button" className="text-muted-foreground" onClick={() => setConfirmClear(false)}>
              Cancel
            </button>
          </p>
        ) : (
          <button type="button" onClick={() => setConfirmClear(true)} className="text-xs text-muted-foreground hover:text-destructive">
            Clear all
          </button>
        ))}
    </SettingsSection>
  );
}
