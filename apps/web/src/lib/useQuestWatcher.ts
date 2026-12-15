// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQuests } from "./questsApi";
import { useToast } from "./toast";

// Module-level, as in useAchievementWatcher: AppShell remounts on every
// navigation, and the same response must not be announced twice.
const announced = new Set<string>();

/**
 * Announces a quest the moment it's done, wherever you are.
 *
 * The server marks a quest done on the request that first sees it finished
 * and lists it in that response's `fresh`, so only the device that fetched
 * it announces it. Clearing the whole week gets a toast of its own.
 */
export function useQuestWatcher() {
  const { data } = useQuests();
  const { toast } = useToast();
  const navigate = useNavigate();

  useEffect(() => {
    if (!data?.week || data.fresh.length === 0) return;
    const view = { label: "View", onClick: () => void navigate({ to: "/stats", hash: "quests" }) };
    for (const id of data.fresh) {
      const key = `${data.week}:${id}`;
      if (announced.has(key)) continue;
      announced.add(key);
      const quest = data.quests.find((candidate) => candidate.id === id);
      if (!quest) continue;
      toast({ variant: "achievement", title: `Quest done: ${quest.title}`, description: quest.description, action: view });
    }
    const clearedKey = `${data.week}:cleared`;
    if (data.quests.length > 0 && data.quests.every((quest) => quest.completedAt) && !announced.has(clearedKey)) {
      announced.add(clearedKey);
      toast({
        variant: "achievement",
        title: "Week cleared",
        description:
          data.weeksCleared > 1
            ? `Every quest done — that's ${data.weeksCleared} weeks cleared. New ones on Monday.`
            : "Every quest done. New ones on Monday.",
        action: view,
      });
    }
  }, [data, navigate, toast]);
}
