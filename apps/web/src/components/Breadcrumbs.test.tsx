// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Breadcrumbs } from "./Breadcrumbs";
import { HistoryButtons } from "./TopNav";

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => <a href={to}>{children}</a>,
  useRouter: () => ({ history: { back: vi.fn(), forward: vi.fn() } }),
}));

afterEach(() => {
  cleanup();
  delete window.arcDesktop;
});

const trail = () => Array.from(screen.getByRole("navigation", { name: "Breadcrumb" }).querySelectorAll("a, span.truncate")).map((el) => el.textContent);

describe("Breadcrumbs", () => {
  it("starts at the library by default", () => {
    render(<Breadcrumbs items={[{ label: "Series", to: "/series" }, { label: "Night School" }]} />);
    expect(trail()).toEqual(["Library", "Series", "Night School"]);
    expect(screen.getByText("Library").closest("a")?.getAttribute("href")).toBe("/browse");
  });

  it("starts a muse's trail at Muses", () => {
    render(<Breadcrumbs section="muses" items={[{ label: "Ava" }]} />);
    expect(trail()).toEqual(["Muses", "Ava"]);
    expect(screen.getByText("Muses").closest("a")?.getAttribute("href")).toBe("/performers");
  });
});

describe("Back and forward buttons", () => {
  it("stay out of a normal browser, which has its own", () => {
    render(<HistoryButtons />);
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
  });

  it("show in the Mac app, dimmed with nowhere to go", () => {
    window.arcDesktop = {} as NonNullable<typeof window.arcDesktop>;
    render(<HistoryButtons />);
    expect((screen.getByRole("button", { name: "Back" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Forward" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
