// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ExternalLink, Loader2, Plus } from "lucide-react";
import { fetchSuggestedPerformers, followFromStashDb, type SuggestedPerformer } from "@/lib/missingScenesApi";
import { setPerformerFollowed } from "@/lib/performerApi";
import { useIsOwner } from "@/lib/profile";
import { qk } from "@/lib/queryKeys";

/**
 * Who to follow next: the people who most often share a scene with someone
 * you follow, at studios you collect. Set as a list of names rather than
 * cards, each with why it's there. Following someone here puts their scenes
 * on Wanted and the calendar; someone not in the library yet is added, linked
 * to StashDB (the owner's to do, since it adds to the library).
 */
export function SuggestedPerformers() {
  const queryClient = useQueryClient();
  const isOwner = useIsOwner();
  const { data: suggestions = [] } = useQuery({
    queryKey: qk.wanted.suggestions,
    queryFn: fetchSuggestedPerformers,
    staleTime: 10 * 60_000,
  });
  const follow = useMutation({
    mutationFn: async (suggestion: SuggestedPerformer) => {
      if (suggestion.local) await setPerformerFollowed(suggestion.local.id, true);
      else await followFromStashDb(suggestion.stashdbId);
    },
    onSuccess: (_, suggestion) => {
      queryClient.setQueryData<SuggestedPerformer[]>(qk.wanted.suggestions, (current) =>
        current?.filter((entry) => entry.stashdbId !== suggestion.stashdbId),
      );
      void queryClient.invalidateQueries({ queryKey: qk.wanted.all });
      void queryClient.invalidateQueries({ queryKey: qk.releaseCalendar });
      void queryClient.invalidateQueries({ queryKey: qk.performers.all });
    },
  });

  if (suggestions.length === 0) return null;

  return (
    <section className="space-y-8 border-t border-border/60 pt-16">
      <div className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-[0.3em] text-primary">Performers to follow</p>
        <h2 className="text-3xl font-black tracking-tight md:text-5xl">Often with who you follow</h2>
        <p className="text-sm text-muted-foreground">Counted from their scenes at studios you collect.</p>
      </div>
      <ol className="divide-y divide-border/50">
        {suggestions.map((suggestion, index) => {
          const pending = follow.isPending && follow.variables?.stashdbId === suggestion.stashdbId;
          const canFollow = suggestion.local !== null || isOwner;
          return (
            <li key={suggestion.stashdbId} className="flex flex-wrap items-center gap-x-6 gap-y-2 py-5">
              <span className="w-8 shrink-0 text-sm font-semibold tabular-nums text-muted-foreground">
                {String(index + 1).padStart(2, "0")}
              </span>
              <span className="min-w-0 flex-1">
                {suggestion.local ? (
                  <Link
                    to="/performer/$performerId"
                    params={{ performerId: String(suggestion.local.id) }}
                    className="sensitive block truncate text-2xl font-black tracking-tight transition-colors hover:text-primary md:text-4xl"
                  >
                    {suggestion.name}
                  </Link>
                ) : (
                  <span className="sensitive block truncate text-2xl font-black tracking-tight md:text-4xl">{suggestion.name}</span>
                )}
                <span className="text-sm text-muted-foreground">
                  <span className="tabular-nums">{suggestion.scenes}</span> scenes with{" "}
                  <span className="sensitive">{suggestion.with.join(" and ")}</span>
                  {!suggestion.local && " · not in your library yet"}
                </span>
              </span>
              <span className="flex items-center gap-4">
                <a
                  href={`https://stashdb.org/performers/${suggestion.stashdbId}`}
                  target="_blank"
                  rel="noreferrer"
                  title="Open on StashDB"
                  className="text-muted-foreground transition-colors hover:text-foreground"
                >
                  <ExternalLink className="size-4" />
                </a>
                {canFollow && (
                  <button
                    type="button"
                    onClick={() => follow.mutate(suggestion)}
                    disabled={follow.isPending}
                    className="flex items-center gap-1.5 rounded-full bg-foreground px-4 py-1.5 text-sm font-semibold text-background transition-opacity hover:opacity-85 disabled:opacity-50"
                  >
                    {pending ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />}
                    {suggestion.local ? "Follow" : "Add & follow"}
                  </button>
                )}
              </span>
            </li>
          );
        })}
      </ol>
      {follow.error && <p className="text-sm text-destructive">{follow.error.message}</p>}
    </section>
  );
}
