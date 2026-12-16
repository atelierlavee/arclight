// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { scanShare } from "./scanApi";

describe("scan progress", () => {
  it("is the share done, capped at all of it, or unknown without a total", () => {
    expect(scanShare({ filesScanned: 25, filesTotal: 100 })).toBe(0.25);
    expect(scanShare({ filesScanned: 120, filesTotal: 100 })).toBe(1);
    expect(scanShare({ filesScanned: 5, filesTotal: null })).toBeNull();
    expect(scanShare({ filesScanned: 0, filesTotal: 0 })).toBeNull();
  });
});
