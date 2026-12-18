// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useMemo } from "react";
import { personalRecords, type Insights } from "@/lib/insights";
import { cn } from "@/lib/utils";

export function Records({ data, onOpenItem }: { data: Insights; onOpenItem: (id: number) => void }) {
  const records = useMemo(() => personalRecords(data), [data]);
  if (records.length === 0) return null;

  return (
    // Big figures over hairlines, like the rest of the page: no cards.
    <dl className="grid gap-x-12 sm:grid-cols-2">
      {records.map((record) => (
        <div key={record.label} className="border-t border-foreground/10 py-7">
          <dt className="text-[11px] font-semibold uppercase tracking-[0.25em] text-muted-foreground">
            {record.label}
          </dt>
          <dd className="mt-2">
            <button
              type="button"
              disabled={!record.itemId}
              onClick={() => record.itemId && onOpenItem(record.itemId)}
              className={cn("group block w-full text-left", record.itemId && "cursor-pointer")}
            >
              <span className="block text-5xl font-black tabular-nums tracking-tighter md:text-6xl">
                {record.value}
              </span>
              {record.detail && (
                <span
                  className={cn(
                    "sensitive mt-2 block truncate text-muted-foreground",
                    record.itemId && "transition-colors group-hover:text-foreground",
                  )}
                >
                  {record.detail}
                </span>
              )}
            </button>
          </dd>
        </div>
      ))}
    </dl>
  );
}
