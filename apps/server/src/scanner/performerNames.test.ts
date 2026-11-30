// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { normalizeName, performerNameFromPath, studioNameFromPath } from "./performerNames.js";

const ROOT = "/media";

describe("normalizeName", () => {
  it("collapses whitespace and trims", () => {
    expect(normalizeName("  Little   Caprice ")).toBe("Little Caprice");
  });

  it("composes to NFC so macOS decomposed names match typed ones", () => {
    // readdir returns decomposed on macOS; the browser sends composed.
    const decomposed = "José";
    expect(normalizeName(decomposed)).toBe("José");
    expect(normalizeName(decomposed).length).toBe(4);
  });
});

describe("performerNameFromPath", () => {
  it("takes the first segment below the root", () => {
    expect(performerNameFromPath(ROOT, `${ROOT}/Alice/a.mp4`)).toBe("Alice");
  });

  it("ignores depth beyond the first segment", () => {
    expect(performerNameFromPath(ROOT, `${ROOT}/Alice/Vixen/2019/a.mp4`)).toBe("Alice");
  });

  it("returns null for a file sitting at the root", () => {
    expect(performerNameFromPath(ROOT, `${ROOT}/a.mp4`)).toBeNull();
  });

  it("rejects bookkeeping directories and bare years", () => {
    expect(performerNameFromPath(ROOT, `${ROOT}/.Trash-1000/a.mp4`)).toBeNull();
    expect(performerNameFromPath(ROOT, `${ROOT}/@eaDir/a.mp4`)).toBeNull();
    expect(performerNameFromPath(ROOT, `${ROOT}/2019/a.mp4`)).toBeNull();
  });

  it("refuses a path that escapes the root", () => {
    expect(performerNameFromPath(ROOT, "/elsewhere/Alice/a.mp4")).toBeNull();
  });
});

describe("studioNameFromPath", () => {
  it("takes the second segment when a file is nested that deep", () => {
    expect(studioNameFromPath(ROOT, `${ROOT}/Alice/Vixen/a.mp4`)).toBe("Vixen");
  });

  it("returns null when there is no studio folder", () => {
    expect(studioNameFromPath(ROOT, `${ROOT}/Alice/a.mp4`)).toBeNull();
  });

  it("rejects a bare year folder as a studio", () => {
    expect(studioNameFromPath(ROOT, `${ROOT}/Alice/2019/a.mp4`)).toBeNull();
  });
});
