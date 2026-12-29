// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const navigate = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => navigate }));
vi.mock("@/lib/toast", () => ({ useToast: () => ({ toast }) }));

import { FindInVideo } from "./FindInVideo";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function open(available: boolean, found: object = {}) {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json(url.includes("check=1") ? { available } : found)));
  const onLeave = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <FindInVideo photoId={5} className="" onLeave={onLeave} />
    </QueryClientProvider>,
  );
  return onLeave;
}

it("opens the photo's video at its moment", async () => {
  const onLeave = open(true, { moment: { id: 8, atSeconds: 90, same: true }, reason: null });
  fireEvent.click(await screen.findByRole("button", { name: "Find in video" }));
  await waitFor(() =>
    expect(navigate).toHaveBeenCalledWith({ to: "/watch/$itemId", params: { itemId: "8" }, search: { autoplay: true, t: 90 } }),
  );
  expect(onLeave).toHaveBeenCalledOnce();
  expect(toast).not.toHaveBeenCalled();
});

it("calls a weak match the closest moment", async () => {
  open(true, { moment: { id: 8, atSeconds: 0, same: false }, reason: null });
  fireEvent.click(await screen.findByRole("button", { name: "Find in video" }));
  await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Closest moment" })));
});

it("stays in the viewer when there is nothing to open", async () => {
  const onLeave = open(true, { moment: null, reason: "notIndexed" });
  fireEvent.click(await screen.findByRole("button", { name: "Find in video" }));
  await waitFor(() => expect(toast).toHaveBeenCalled());
  expect(navigate).not.toHaveBeenCalled();
  expect(onLeave).not.toHaveBeenCalled();
});

it("isn't there when the photo has no video", async () => {
  open(false);
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(screen.queryByRole("button")).toBeNull();
});
