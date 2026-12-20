// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { ArrowUpRight } from "lucide-react";
import { desktop, type CompanionCommand } from "@/lib/desktopBridge";

/** The pieces every part of the menu bar panel (pages/CompanionPage.tsx) shares. */

export async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) throw new Error(`Request failed: ${res.status}`);
  return res.json() as Promise<T>;
}

/** Shows the main window at a page of the library. */
export const openInMain = (path: string) => desktop()?.openInMain?.(path);
/** Brings the main window forward without moving it anywhere. */
export const showMain = () => desktop()?.showMain?.();
/** Acts in the main window: the player, the queue, discreet mode and so on. */
export const send = (command: CompanionCommand) => desktop()?.command?.(command);

/** Plays a video in the main window, from where you left it or the start. */
export function playInMain(id: number, resume: boolean): void {
  openInMain(`/watch/${id}?autoplay=true${resume ? "&resume=true" : ""}`);
}

/**
 * Marks a row for the keyboard: the arrow keys move between these, from the
 * search box down (useRowKeyboard).
 */
export const ROW = { "data-row": "" } as const;

export const rowClass =
  "flex w-full items-center gap-3 px-5 py-2 text-left transition-colors hover:bg-foreground/[0.06] focus-visible:bg-foreground/[0.08] focus-visible:outline-none";

/**
 * Up and down through the panel's rows, search box first, as a menu would.
 * Enter is the row's own click. Put on the panel's outermost element.
 */
export function onRowKeys(event: React.KeyboardEvent<HTMLElement>): void {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  const rows = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("[data-row]"));
  if (rows.length === 0) return;
  // A slider uses the arrows itself.
  if ((event.target as HTMLElement).matches("input[type=range]")) return;
  event.preventDefault();
  const at = rows.indexOf(document.activeElement as HTMLElement);
  const next =
    event.key === "ArrowDown" ? Math.min(rows.length - 1, at + 1) : Math.max(0, at === -1 ? 0 : at - 1);
  rows[next]?.focus();
  rows[next]?.scrollIntoView?.({ block: "nearest" });
}

export function Section({
  title,
  count,
  onMore,
  children,
}: {
  title: string;
  count?: number;
  onMore?: () => void;
  children: React.ReactNode;
}) {
  return (
    <section className="pt-4">
      <h2 className="flex items-baseline justify-between px-5 pb-1.5">
        <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          {title}
          {count ? <span className="ml-2 text-foreground">{count}</span> : null}
        </span>
        {onMore && (
          <button
            type="button"
            onClick={onMore}
            className="flex items-center gap-0.5 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
          >
            All
            <ArrowUpRight className="size-3" />
          </button>
        )}
      </h2>
      {children}
    </section>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <p className="px-5 py-2 text-[13px] text-muted-foreground/80">{children}</p>;
}

/** "1:05:09" or "12:04". */
export function clock(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}
