// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RankBadge } from "./RankBadge";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to, ...rest }: { children: React.ReactNode; to: string }) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
  useNavigate: () => () => Promise.resolve(),
}));

const appearance = vi.hoisted(() => ({ discreet: false }));
vi.mock("@/lib/appearance", () => ({ useAppearance: () => appearance }));
const toast = vi.hoisted(() => vi.fn());
vi.mock("@/lib/toast", () => ({ useToast: () => ({ toast }) }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  toast.mockReset();
  appearance.discreet = false;
  document.documentElement.removeAttribute("data-finish");
});

function body(overrides: Record<string, unknown> = {}) {
  return {
    hidden: false,
    sin: 1600,
    rank: { index: 2, name: "Hooked", min: 1500, next: { name: "Devoted", min: 4000 } },
    season: { key: "2026-Q4", number: 1, name: "Velvet", start: "", end: "", sin: 1600, level: 6, levelSin: 100, perLevel: 300, maxLevel: 30 },
    challenges: [],
    rewards: [{ id: "finish-oxblood", kind: "finish", name: "Oxblood", level: 3, description: "Red.", unlockedAt: "2026-12-01" }],
    finish: "finish-oxblood",
    flair: null,
    history: [],
    announcements: { reveal: null, rankUp: null, levelUp: null, unlocks: [] },
    ...overrides,
  };
}

function renderBadge(response: unknown) {
  const fetchMock = vi.fn(async () => Response.json(response));
  vi.stubGlobal("fetch", fetchMock);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <RankBadge />
    </QueryClientProvider>,
  );
  return fetchMock;
}

describe("RankBadge", () => {
  it("shows the level, names the rank, and wears the chosen finish", async () => {
    renderBadge(body());
    const link = await screen.findByRole("link", { name: /Hooked · Level 6/ });
    expect(link).toHaveAttribute("href", "/season");
    expect(link).toHaveTextContent("6");
    expect(document.documentElement.getAttribute("data-finish")).toBe("finish-oxblood");
  });

  it("hides the rank's name in discreet mode", async () => {
    appearance.discreet = true;
    renderBadge(body());
    expect(await screen.findByRole("link", { name: "Level 6" })).toBeInTheDocument();
    expect(screen.queryByText(/Hooked/)).not.toBeInTheDocument();
  });

  it("renders nothing for a decoy session", async () => {
    const fetchMock = renderBadge({ hidden: true });
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("shows a rank-up full screen, toasts the level, and acknowledges", async () => {
    const fetchMock = renderBadge(
      body({ announcements: { reveal: null, rankUp: { rank: "Hooked" }, levelUp: { level: 6 }, unlocks: ["finish-oxblood"] } }),
    );
    expect(await screen.findByRole("dialog", { name: "New rank: Hooked" })).toBeInTheDocument();
    expect(screen.getByText("You've become Hooked.")).toBeInTheDocument();
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Level 6." }));
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Oxblood unlocked." }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith("/api/progress/ack", expect.objectContaining({ method: "POST" })),
    );
  });
});
