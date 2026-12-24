// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/statsApi", () => ({ useLibraryStats: () => ({ data: undefined }) }));
const { sectionFor } = await import("./navData");

const activeTab = (pathname: string, search: Record<string, unknown> = {}) => {
  const section = sectionFor(pathname, search);
  return section && `${section.name}/${section.tabs.find((tab) => tab.active(pathname, search))?.label}`;
};

describe("section tabs", () => {
  it("gives every section page a tab", () => {
    expect(activeTab("/browse")).toBe("Library/Videos");
    expect(activeTab("/map")).toBe("Library/Map");
    expect(activeTab("/albums")).toBe("Library/Photos");
    expect(activeTab("/stills")).toBe("Library/Photos");
    expect(activeTab("/folders")).toBe("Library/Folders");
    expect(activeTab("/studios")).toBe("Muses/Studios");
    expect(activeTab("/feed")).toBe("Feed/Your feed");
    expect(activeTab("/feed", { view: "calendar" })).toBe("Feed/Released");
    expect(activeTab("/wanted")).toBe("Feed/Wanted");
    expect(activeTab("/diary")).toBe("You/Activity");
  });

  it("leaves single pages to their breadcrumbs", () => {
    expect(sectionFor("/performer/3", {})).toBeNull();
    expect(sectionFor("/series/2", {})).toBeNull();
    expect(sectionFor("/watch/9", {})).toBeNull();
    expect(sectionFor("/", {})).toBeNull();
  });
});
