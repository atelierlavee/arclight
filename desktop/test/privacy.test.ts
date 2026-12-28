// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The data folder is Electron's userData; here a throwaway folder instead.
let root = "";
vi.mock("electron", () => ({ app: { getPath: () => root, setPath: () => {} } }));

const { dataPaths, moveAppDataOutOfSpotlight } = await import("../src/paths");
const { loadSettings } = await import("../src/settings");

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "arc-light-desktop-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("hideFromCapture", () => {
  it("is on by default", () => {
    expect(loadSettings().hideFromCapture).toBe(true);
  });

  it("is on for settings saved before it existed", () => {
    writeFileSync(dataPaths().settings, JSON.stringify({ port: 47300, lanAccess: false }));
    expect(loadSettings().hideFromCapture).toBe(true);
  });

  it("stays off once turned off", () => {
    writeFileSync(dataPaths().settings, JSON.stringify({ hideFromCapture: false }));
    expect(loadSettings().hideFromCapture).toBe(false);
  });
});

describe("moveAppDataOutOfSpotlight", () => {
  it("keeps the images in a folder Spotlight skips", () => {
    expect(path.basename(dataPaths().appData)).toBe("app-data.noindex");
  });

  it("renames the old folder once, keeping what is in it", () => {
    mkdirSync(path.join(root, "app-data", "posters"), { recursive: true });
    writeFileSync(path.join(root, "app-data", "posters", "1.jpg"), "poster");

    expect(moveAppDataOutOfSpotlight()).toBe(true);
    expect(existsSync(path.join(root, "app-data"))).toBe(false);
    expect(readFileSync(path.join(dataPaths().appData, "posters", "1.jpg"), "utf8")).toBe("poster");

    // The second start has nothing to do.
    expect(moveAppDataOutOfSpotlight()).toBe(false);
    expect(readFileSync(path.join(dataPaths().appData, "posters", "1.jpg"), "utf8")).toBe("poster");
  });

  it("does nothing on a fresh install", () => {
    expect(moveAppDataOutOfSpotlight()).toBe(false);
    expect(existsSync(dataPaths().appData)).toBe(false);
  });

  it("never renames over a folder that is already there", () => {
    mkdirSync(path.join(root, "app-data"));
    writeFileSync(path.join(root, "app-data", "old.jpg"), "old");
    mkdirSync(dataPaths().appData);
    writeFileSync(path.join(dataPaths().appData, "new.jpg"), "new");

    expect(moveAppDataOutOfSpotlight()).toBe(false);
    expect(readFileSync(path.join(dataPaths().appData, "new.jpg"), "utf8")).toBe("new");
    expect(existsSync(path.join(root, "app-data", "old.jpg"))).toBe(true);
  });
});
