// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { nextSixAm } from "./tasteApi";

describe("nextSixAm", () => {
  it("ends an evening's mood at six the next morning", () => {
    const end = nextSixAm(new Date(2026, 11, 28, 22, 30));
    expect(end).toEqual(new Date(2026, 11, 29, 6, 0, 0, 0));
  });

  it("ends a mood chosen after midnight at six the same morning", () => {
    expect(nextSixAm(new Date(2026, 11, 29, 1, 15))).toEqual(new Date(2026, 11, 29, 6, 0, 0, 0));
  });

  it("goes to tomorrow from six on, and across a month's end", () => {
    expect(nextSixAm(new Date(2026, 11, 29, 6, 0))).toEqual(new Date(2026, 11, 30, 6, 0, 0, 0));
    expect(nextSixAm(new Date(2026, 11, 31, 20, 0))).toEqual(new Date(2027, 0, 1, 6, 0, 0, 0));
  });
});
