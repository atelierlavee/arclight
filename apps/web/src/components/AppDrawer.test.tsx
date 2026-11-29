// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useState } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AppDrawer } from "./AppDrawer";

const owner = vi.hoisted(() => ({ value: true }));
vi.mock("@/lib/profile", () => ({ useIsOwner: () => owner.value }));
vi.mock("@/lib/navData", () => ({ useInboxCount: () => 4 }));
vi.mock("@/lib/statsApi", () => ({
  useLibraryStats: () => ({
    data: {
      videoMissing: 2,
      lastScan: { status: "completed", startedAt: new Date().toISOString(), finishedAt: new Date().toISOString() },
      lastBackup: null,
    },
  }),
}));
vi.mock("./appActions", () => ({
  useAppActions: () => ({
    discreet: false,
    scan: vi.fn(),
    toggleDiscreet: vi.fn(),
    toggleFocus: vi.fn(),
    openAppearance: vi.fn(),
  }),
}));
vi.mock("./SurpriseMe", () => ({ SurpriseMe: () => null }));

function Harness() {
  const [open, setOpen] = useState(true);
  return (
    <>
      <span data-testid="state">{open ? "open" : "closed"}</span>
      <AppDrawer open={open} onClose={() => setOpen(false)} nowPlayingId={null} onOpenNowPlaying={() => {}} />
      <Outlet />
    </>
  );
}

function renderDrawer() {
  const rootRoute = createRootRoute({ component: Harness });
  const page = (path: string) =>
    createRoute({ getParentRoute: () => rootRoute, path, component: () => <p>{path} page</p> });
  const router = createRouter({
    routeTree: rootRoute.addChildren([page("/"), page("/studios")]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

describe("AppDrawer", () => {
  beforeEach(() => {
    owner.value = true;
    localStorage.clear();
  });

  it("lists every group, with live details for the owner", async () => {
    renderDrawer();
    for (const title of ["Watch", "Library", "You", "Do", "Settings"]) {
      expect(await screen.findByRole("heading", { name: title })).toBeInTheDocument();
    }
    for (const page of ["Browse", "Performers", "Studios", "Albums", "Your stats", "Vault"]) {
      expect(screen.getByRole("link", { name: page })).toBeInTheDocument();
    }
    expect(screen.getByRole("link", { name: /Inbox\s*4/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Missing files\s*2/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Scan library/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Backup & data" })).toBeInTheDocument();
    expect(screen.getByText("Never backed up")).toBeInTheDocument();
  });

  it("leaves library management out for other profiles", async () => {
    owner.value = false;
    renderDrawer();
    expect(await screen.findByRole("link", { name: "Studios" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Inbox/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Missing files/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Scan library/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Backup & data" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Personal" })).toBeInTheDocument();
  });

  it("narrows to what you type and opens the top match on Enter", async () => {
    const router = renderDrawer();
    const field = await screen.findByRole("combobox");
    fireEvent.change(field, { target: { value: "stud" } });
    const options = screen.getAllByRole("option");
    expect(options[0]).toHaveTextContent("Studios");
    expect(options.at(-1)).toHaveTextContent("Search the library for “stud”");
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(router.state.location.pathname).toBe("/studios"));
    expect(screen.getByTestId("state")).toHaveTextContent("closed");
    expect(JSON.parse(localStorage.getItem("arclight:launcher-recent") ?? "[]")).toEqual(["studios"]);
  });

  it("finds pages by other words for them", async () => {
    renderDrawer();
    const field = await screen.findByRole("combobox");
    fireEvent.change(field, { target: { value: "photos" } });
    expect(screen.getAllByRole("option")[0]).toHaveTextContent("Albums");
  });

  it("clears the query on the first Escape and closes on the second", async () => {
    renderDrawer();
    const field = await screen.findByRole("combobox");
    fireEvent.change(field, { target: { value: "feed" } });
    fireEvent.keyDown(field, { key: "Escape" });
    expect(field).toHaveValue("");
    expect(screen.getByTestId("state")).toHaveTextContent("open");
    fireEvent.keyDown(field, { key: "Escape" });
    expect(screen.getByTestId("state")).toHaveTextContent("closed");
  });

  it("closes and navigates when a page is clicked", async () => {
    const router = renderDrawer();
    fireEvent.click(await screen.findByRole("link", { name: "Studios" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/studios"));
    expect(screen.getByTestId("state")).toHaveTextContent("closed");
  });
});
