// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SourcePicker } from "./SourcePicker";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderPicker(value: number | null, onPick = vi.fn()) {
  // The sheet asks who you follow, for faces; no one is enough here.
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ performers: [], studios: [] })));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <SourcePicker
        label="For"
        items={[
          { key: 12, name: "Ava", count: 30 },
          { key: 7, name: "Bea", count: 4 },
        ]}
        total={34}
        value={value}
        onPick={onPick}
      />
    </QueryClientProvider>,
  );
  return onPick;
}

describe("SourcePicker", () => {
  it("shows the label and who is picked, by key", () => {
    renderPicker(7);
    expect(screen.getByRole("button", { name: /For:/ })).toHaveTextContent("For:Bea");
  });

  it("reads Everyone when nothing is picked", () => {
    renderPicker(null);
    expect(screen.getByRole("button", { name: /For:/ })).toHaveTextContent("Everyone");
  });

  it("hands back the key of who was chosen, and null for Everyone", () => {
    const onPick = renderPicker(12);
    fireEvent.click(screen.getByRole("button", { name: /For:/ }));
    fireEvent.click(screen.getByRole("button", { name: /Bea/ }));
    expect(onPick).toHaveBeenLastCalledWith(7);
    fireEvent.click(screen.getByRole("button", { name: /For:/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Everyone/ }));
    expect(onPick).toHaveBeenLastCalledWith(null);
  });

  it("narrows the sheet by name and drops Everyone while searching", () => {
    renderPicker(null);
    fireEvent.click(screen.getByRole("button", { name: /For:/ }));
    expect(screen.getByRole("dialog", { name: "Who it's for" })).toBeInTheDocument();
    const search = screen.getByRole("textbox", { name: "Search who you follow" });
    fireEvent.change(search, { target: { value: "av" } });
    expect(screen.getByRole("button", { name: /Ava/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Bea/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Everyone/ })).not.toBeInTheDocument();
    fireEvent.change(search, { target: { value: "zz" } });
    expect(screen.getByText("No one by that name.")).toBeInTheDocument();
  });
});
