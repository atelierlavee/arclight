// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchAiSettings, fetchAiStatus, KEEP_CHOICES, saveAiSettings } from "@/lib/aiApi";
import { qk } from "@/lib/queryKeys";
import { SettingsSection } from "./SettingsSection";

/**
 * How long this profile's Ask chats are kept. Only shown when Ask is
 * offered; the server prunes daily (ai/ask/chats.ts).
 */
export function AskChatsSettingsSection() {
  const queryClient = useQueryClient();
  const { data: status } = useQuery({ queryKey: qk.ai.status, queryFn: fetchAiStatus, staleTime: 60_000 });
  const { data } = useQuery({ queryKey: qk.ai.settings, queryFn: fetchAiSettings, enabled: status?.ask === true });
  const save = useMutation({
    mutationFn: saveAiSettings,
    onSuccess: (next) => queryClient.setQueryData(qk.ai.settings, next),
  });

  if (!status?.ask) return null;
  return (
    <SettingsSection
      title="Ask chats"
      description="Chats with Ask in ⌘K are saved to this profile, never under private viewing, and left out of backups. Older ones are deleted automatically."
    >
      <label className="flex items-center justify-between gap-4 text-sm">
        <span>Keep chats for</span>
        <select
          value={data?.keepChatsDays ?? 30}
          disabled={!data || save.isPending}
          onChange={(event) => save.mutate(Number(event.target.value))}
          className="w-44 rounded-md bg-foreground/10 px-3 py-1.5 text-sm outline-none transition-colors hover:bg-foreground/15 focus:ring-1 focus:ring-ring/60 disabled:opacity-40"
        >
          {KEEP_CHOICES.map((choice) => (
            <option key={choice.days} value={choice.days}>
              {choice.label}
            </option>
          ))}
        </select>
      </label>
      {save.isError && <p className="text-sm text-destructive">{save.error.message}</p>}
    </SettingsSection>
  );
}
