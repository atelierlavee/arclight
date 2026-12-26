// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

/**
 * The row under the bar, on a tablet or wider, holding the page's own
 * actions (sort, view, Redraw…) at its right end, so the bar itself is the
 * same on every page. A section's pages are in the menus under the bar's
 * links instead. It takes only its own height, sitting in the room pages
 * already leave under the bar. Not drawn on a page with no actions.
 */
export function PageActionsRow({
  hasActions,
  actionsRef,
}: {
  hasActions: boolean;
  /** Where AppShell portals the page's actions. */
  actionsRef: (element: HTMLElement | null) => void;
}) {
  if (!hasActions) return null;
  return (
    <div
      ref={actionsRef}
      className="cinema-hide focus-hide relative z-20 -mb-[44px] flex min-h-8 items-center justify-end gap-3 px-6 pt-[44px]"
    />
  );
}
