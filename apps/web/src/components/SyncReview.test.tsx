// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { RenameListSheet } from "./SyncReview";
import type { PlannedRename } from "@/lib/syncApi";

const row = (fileId: number, title: string, from: string, to: string): PlannedRename => ({
  fileId,
  itemId: fileId,
  title,
  thumbnailFile: null,
  from,
  to,
  error: null,
});

const titles = () =>
  within(screen.getByRole("list"))
    .getAllByRole("listitem")
    .map((item) => item.querySelector("p")?.textContent);

describe("RenameListSheet", () => {
  const renames = [row(1, "Zebra Night", "z.mp4", "[S] - Zebra Night.mp4"), row(2, "apple pie", "a.mp4", "[S] - apple pie.mp4")];
  const waiting = [row(3, "Mango", "m.mp4", "[S] - Mango.mp4")];

  it("lists every rename A to Z by title, with a poster each", () => {
    render(<RenameListSheet renames={renames} waiting={waiting} onClose={() => {}} />);
    expect(titles()).toEqual(["apple pie", "Mango", "Zebra Night"]);
    expect(screen.getByText("Waiting for drive")).toBeInTheDocument();
    expect(document.querySelectorAll("img")).toHaveLength(3);
  });

  it("searches titles and both file names", async () => {
    render(<RenameListSheet renames={renames} waiting={waiting} onClose={() => {}} />);
    await userEvent.type(screen.getByRole("searchbox"), "z.mp4");
    expect(titles()).toEqual(["Zebra Night"]);
    await userEvent.clear(screen.getByRole("searchbox"));
    await userEvent.type(screen.getByRole("searchbox"), "nothing like it");
    expect(screen.getByText(/Nothing matches/)).toBeInTheDocument();
  });

  it("shows ready or waiting alone when there are both", async () => {
    render(<RenameListSheet renames={renames} waiting={waiting} onClose={() => {}} />);
    await userEvent.click(screen.getByRole("radio", { name: /Waiting/ }));
    expect(titles()).toEqual(["Mango"]);
  });

  it("closes on Escape", async () => {
    const onClose = vi.fn();
    render(<RenameListSheet renames={renames} waiting={[]} onClose={onClose} />);
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalled();
  });
});
