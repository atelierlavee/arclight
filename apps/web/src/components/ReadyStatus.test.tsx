// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Ready } from "@/lib/ready";
import { readyActive, readyPercent, readyStepLine } from "@/lib/ready";
import { ReadyStatus } from "./ReadyStatus";

vi.mock("@/lib/profile", async (original) => ({ ...(await original<object>()), useIsOwner: () => true }));

const ready = (extra: Partial<Ready> = {}): Ready => ({
  steps: [
    { key: "photos", done: 40, total: 40 },
    { key: "videos", done: 420, total: 600 },
    { key: "sound", done: 0, total: 600 },
  ],
  done: 460,
  total: 1240,
  working: true,
  paused: null,
  ...extra,
});

function show(value: Ready) {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ job: null, artworkPending: 0, ready: value })));
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ReadyStatus />
    </QueryClientProvider>,
  );
}

afterEach(() => vi.unstubAllGlobals());

describe("getting the library ready", () => {
  it("shows how far it is and what it's on", async () => {
    show(ready());
    expect(await screen.findByText("Looking at videos · 420 of 600")).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "37");
  });

  it("says why it's paused", async () => {
    show(ready({ working: false, paused: "a video is playing" }));
    expect(await screen.findByText(/Paused while a video is playing/)).toBeInTheDocument();
  });

  it("never says 100% while something is left, and is quiet with nothing to do", () => {
    expect(readyPercent(ready({ done: 1239 }))).toBe(99);
    expect(readyActive(ready({ working: false }))).toBe(false);
    expect(readyStepLine(ready({ steps: [{ key: "sound", done: 3, total: 3 }] }))).toBeNull();
  });
});
