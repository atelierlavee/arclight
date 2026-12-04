// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ExternalLink, Loader2 } from "lucide-react";
import { EditDialog } from "./EditDialog";
import { EDIT_INPUT } from "@/lib/editForm";
import { linkStashDbStudio, searchStashDbStudios } from "@/lib/stashdbApi";
import type { StudioDetail } from "@/lib/studioApi";
import { qk } from "@/lib/queryKeys";

/**
 * Link a studio to its StashDB entry: search by name, pick the right one
 * (the network beside each tells apart near-namesakes), done. With a link,
 * Wanted and the release calendar match the studio exactly instead of by
 * name. A linked studio can be unlinked from the same place.
 */
export function StashDbStudioDialog({ studio, onClose }: { studio: StudioDetail; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [term, setTerm] = useState(studio.name);
  const [searched, setSearched] = useState(studio.name);
  const results = useQuery({
    queryKey: qk.stashDbStudios(searched),
    queryFn: () => searchStashDbStudios(searched),
    // A lookup is a request to someone else's server: once per search.
    staleTime: Infinity,
    retry: false,
  });
  const link = useMutation({
    mutationFn: (stashdbId: string | null) => linkStashDbStudio(studio.id, stashdbId),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: qk.studio.detail(studio.id) });
      // Studio matching changed: what's wanted and what's on the calendar may too.
      void queryClient.invalidateQueries({ queryKey: qk.wanted.all });
      void queryClient.invalidateQueries({ queryKey: qk.releaseCalendar });
      onClose();
    },
  });

  return (
    <EditDialog
      title={
        <>
          Link <span className="sensitive">{studio.name}</span> to StashDB
        </>
      }
      onClose={onClose}
    >
      <div className="space-y-3">
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (term.trim()) setSearched(term.trim());
          }}
        >
          <input
            value={term}
            onChange={(event) => setTerm(event.target.value)}
            className={EDIT_INPUT}
            aria-label="Studio name to look up"
          />
          <button type="submit" className="shrink-0 rounded-md bg-secondary px-3 text-sm transition-colors hover:bg-accent">
            Search
          </button>
        </form>

        {results.isFetching ? (
          <Loader2 className="mx-auto size-4 animate-spin text-muted-foreground" />
        ) : results.error ? (
          <p className="text-xs text-destructive">{results.error.message}</p>
        ) : results.data?.length === 0 ? (
          <p className="text-sm text-muted-foreground">No studio on StashDB by that name.</p>
        ) : (
          <ul className="space-y-1.5">
            {results.data?.map((candidate) => {
              const current = candidate.id === studio.stashdbId;
              return (
                <li key={candidate.id} className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => link.mutate(current ? null : candidate.id)}
                    disabled={link.isPending}
                    className="flex min-w-0 flex-1 items-center gap-3 rounded-md border border-border px-2 py-2 text-left transition-colors hover:bg-accent disabled:opacity-50"
                  >
                    <span className="flex h-10 w-16 shrink-0 items-center justify-center overflow-hidden rounded bg-white/90">
                      {candidate.image && (
                        <img src={candidate.image} alt="" referrerPolicy="no-referrer" className="max-h-full max-w-full object-contain" />
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{candidate.name}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {[candidate.parent && `Part of ${candidate.parent}`, candidate.url?.replace(/^https?:\/\/(www\.)?/, "")]
                          .filter(Boolean)
                          .join(" · ") || "No details"}
                      </span>
                    </span>
                    <span className="shrink-0 text-xs font-medium">
                      {current ? (
                        <span className="flex items-center gap-1 text-primary">
                          <Check className="size-3.5" /> Linked · unlink
                        </span>
                      ) : (
                        "Link"
                      )}
                    </span>
                  </button>
                  <a
                    href={`https://stashdb.org/studios/${candidate.id}`}
                    target="_blank"
                    rel="noreferrer"
                    title="Open on StashDB"
                    className="shrink-0 text-muted-foreground hover:text-foreground"
                  >
                    <ExternalLink className="size-4" />
                  </a>
                </li>
              );
            })}
          </ul>
        )}
        {link.error && <p className="text-xs text-destructive">{link.error.message}</p>}
        {studio.stashdbId && !results.data?.some((candidate) => candidate.id === studio.stashdbId) && (
          <p className="text-xs text-muted-foreground">
            Linked to a StashDB studio not in these results.{" "}
            <button type="button" onClick={() => link.mutate(null)} className="underline hover:text-foreground">
              Unlink
            </button>
          </p>
        )}
      </div>
    </EditDialog>
  );
}
