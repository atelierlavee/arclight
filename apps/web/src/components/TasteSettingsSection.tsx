// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchTasteLearned, resetTaste, undoDismiss } from "@/lib/tasteApi";
import { qk } from "@/lib/queryKeys";
import { SettingsSection } from "./SettingsSection";
import { MoodEditor } from "./MoodEditor";

const buttonClass =
  "inline-flex min-h-9 items-center rounded-md border border-border px-3 text-sm transition-colors hover:bg-accent disabled:opacity-50";

/**
 * What the taste engine has learned about this profile (lib/tasteApi.ts):
 * who and what it thinks you go for, what each mood has learned, what it
 * learns from, the videos you turned down, and starting over.
 */
export function TasteSettingsSection() {
  const queryClient = useQueryClient();
  const { data } = useQuery({ queryKey: qk.taste.learned, queryFn: fetchTasteLearned });
  const [confirming, setConfirming] = useState(false);
  const [editingMoods, setEditingMoods] = useState(false);
  const refresh = () => void queryClient.invalidateQueries({ queryKey: qk.taste.all });
  const takeBack = useMutation({
    mutationFn: ({ id, moodId }: { id: number; moodId: number | null }) => undoDismiss(id, moodId),
    onSuccess: refresh,
  });
  const reset = useMutation({
    mutationFn: resetTaste,
    onSuccess: () => {
      setConfirming(false);
      refresh();
    },
  });

  if (!data) return null;
  const { signals } = data;
  const learnsFrom = [
    signals.rated && `${signals.rated} rated`,
    signals.os && `${signals.os} with an o`,
    signals.fired && `${signals.fired} marked hot`,
    signals.finished && `${signals.finished} finished`,
  ].filter(Boolean);

  return (
    <SettingsSection
      title="Your taste"
      description="What Made for tonight, For you and More like this have learned from how you watch. It stays on this profile and never leaves the app."
    >
      {data.ready ? (
        <div className="space-y-3 text-sm">
          <Chips label="Muses" names={data.muses.map((m) => m.name)} />
          <Chips label="Tags" names={data.tags.map((t) => t.name)} />
          <Chips label="Studios" names={data.studios.map((s) => s.name)} />
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          Still getting to know you. Rate what you watch, mark what&rsquo;s hot, finish what you love: it learns from all
          of it.
        </p>
      )}

      <div className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Moods</p>
        {data.moods.length > 0 && (
          <ul className="space-y-1.5">
            {data.moods.map((mood) => {
              const learned = [...mood.muses.slice(0, 3), ...mood.tags.slice(0, 3)].map((n) => n.name);
              return (
                <li key={mood.id} className="flex flex-wrap items-baseline gap-x-2 text-sm">
                  <span className="font-medium">{mood.name}</span>
                  <span className="sensitive text-xs text-muted-foreground">
                    {mood.learned && learned.length > 0 ? learned.join(", ") : "Still learning"}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        <button type="button" className={buttonClass} onClick={() => setEditingMoods(true)}>
          Edit moods
        </button>
        {editingMoods && <MoodEditor onClose={() => setEditingMoods(false)} />}
      </div>

      {learnsFrom.length > 0 && (
        <p className="text-xs text-muted-foreground">
          Learning from {learnsFrom.join(", ")}
          {data.parts.picture ? ", and what's on screen when you mark it" : ""}.
        </p>
      )}

      {data.dismissed.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Not for me</p>
          <ul className="space-y-1.5">
            {data.dismissed.map((item) => (
              <li key={`${item.id}-${item.mood?.id ?? 0}`} className="flex items-center justify-between gap-3 text-sm">
                <span className="min-w-0 truncate">
                  <span className="sensitive">{item.title}</span>
                  {item.mood && <span className="text-xs text-muted-foreground"> · in {item.mood.name}</span>}
                </span>
                <button
                  type="button"
                  className={buttonClass}
                  disabled={takeBack.isPending}
                  onClick={() => takeBack.mutate({ id: item.id, moodId: item.mood?.id ?? null })}
                >
                  Take back
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {confirming ? (
          <>
            <span className="text-sm">Forget what watching taught it, and every Not for me? Ratings stay.</span>
            <button type="button" className={buttonClass} disabled={reset.isPending} onClick={() => reset.mutate()}>
              Start over
            </button>
            <button type="button" className={buttonClass} onClick={() => setConfirming(false)}>
              Cancel
            </button>
          </>
        ) : (
          <button type="button" className={buttonClass} onClick={() => setConfirming(true)}>
            Start over…
          </button>
        )}
      </div>
      {reset.isError && <p className="text-sm text-destructive">Couldn&rsquo;t start over. Try again.</p>}
    </SettingsSection>
  );
}

function Chips({ label, names }: { label: string; names: string[] }) {
  if (names.length === 0) return null;
  return (
    <div className="space-y-1.5">
      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{label}</p>
      <ul className="flex flex-wrap gap-1.5">
        {names.map((name) => (
          <li key={name} className="sensitive rounded-full bg-secondary px-2.5 py-1 text-xs">
            {name}
          </li>
        ))}
      </ul>
    </div>
  );
}
