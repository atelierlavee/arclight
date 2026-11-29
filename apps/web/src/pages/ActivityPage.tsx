// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { AppShell } from "@/components/AppShell";
import { YouTabs } from "@/components/YouTabs";
import { ActivityLog } from "@/components/ActivityLog";

/** Everything that happened in your library: the You area's Activity tab. */
export function ActivityPage() {
  return (
    // No shell title: the opening is the title, as on the Stats tab.
    <AppShell actions={<YouTabs />}>
      <ActivityLog />
    </AppShell>
  );
}
