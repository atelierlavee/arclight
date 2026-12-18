// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Routes must ask library/visibility.ts what is visible, not spell it out.
 *
 * The visibility rule has grown a part at a time — in scope, then not
 * missing, then approved, then empty for the decoy — and every query that
 * wrote the rule out by hand froze it at whatever it was that day. That is
 * how the storage, duplicates and performer-network views once came to show
 * items the rest of the app left out. This reads the route files and fails
 * when one filters on scope and missing-ness itself, so the next hand-rolled
 * copy is caught in review rather than in use.
 *
 * Static and approximate on purpose: it looks for the filter shapes the code
 * actually uses (Drizzle `eq(x.inScope, …)` / `isNull(x.missingSince)` and
 * their raw-SQL spellings), after stripping comments.
 */

const API_DIR = path.resolve(import.meta.dirname, "../api");

/**
 * Files allowed to filter by hand, and why. Each of these wants a set of items
 * that is deliberately *not* "what the library shows", so visibleItems()
 * would be the wrong answer rather than a missed helper.
 */
const EXEMPT: Record<string, string> = {
  // Library health counts missing videos, which visibleItems() excludes by
  // definition.
  "stats.ts": "counts missing videos for library health",
};

const SCOPE_FILTER = /\beq\(\s*\w+\.inScope\b|\.inScope\}\s*=|\bin_scope\s*(=|is\b)/;
const MISSING_FILTER =
  /\bis(Not)?Null\(\s*\w+\.missingSince\s*\)|\.missingSince\}\s+is\b|\bmissing_since\s+is\b/;

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

function routeFiles(): string[] {
  return readdirSync(API_DIR).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
}

describe("visibility rule drift", () => {
  it("finds the route files", () => {
    expect(routeFiles().length).toBeGreaterThan(20);
  });

  it("no route file filters on scope and missing-ness by hand", () => {
    const offenders = routeFiles().filter((file) => {
      if (file in EXEMPT) return false;
      const code = stripComments(readFileSync(path.join(API_DIR, file), "utf8"));
      return SCOPE_FILTER.test(code) && MISSING_FILTER.test(code);
    });
    expect(
      offenders,
      "use visibleItems()/visibleItemsSql()/notMissing() from library/visibility.ts, " +
        "or add the file to EXEMPT with the reason",
    ).toEqual([]);
  });

  it("every exemption is still needed", () => {
    // A stale exemption would quietly cover a file that later starts
    // hand-rolling the rule for no good reason.
    const unneeded = Object.keys(EXEMPT).filter((file) => {
      const code = stripComments(readFileSync(path.join(API_DIR, file), "utf8"));
      return !(SCOPE_FILTER.test(code) && MISSING_FILTER.test(code));
    });
    expect(unneeded).toEqual([]);
  });

  it("the patterns catch the shapes they are meant to", () => {
    const drizzle = "and(eq(mediaItems.inScope, true), isNull(mediaItems.missingSince))";
    const raw = "where m.in_scope = true and m.missing_since is null";
    const template = "sql`${mediaItems.inScope} = true and ${mediaItems.missingSince} is null`";
    for (const code of [drizzle, raw, template]) {
      expect(SCOPE_FILTER.test(code) && MISSING_FILTER.test(code), code).toBe(true);
    }
    // Selecting the column to report it is not filtering on it.
    expect(MISSING_FILTER.test("missingSince: mediaItems.missingSince,")).toBe(false);
  });
});

/**
 * The decoy rule — the decoy profile sees nothing — is written once, as
 * `notDecoy` in library/visibility.ts, and every list and by-id lookup goes
 * through it. A query that checks profiles.is_decoy itself is a second copy
 * that can drift from the first, so outside that file no query may.
 * (Drizzle's `profiles.isDecoy`, used by auth to find or refuse the decoy
 * profile, is about the profile rather than the library and is not matched.)
 */
const DECOY_RULE_ALLOWED: Record<string, string> = {
  "library/visibility.ts": "notDecoy itself",
};

const DECOY_RULE = /\bis_decoy\b/;
const SRC_DIR = path.resolve(import.meta.dirname, "..");

function sourceFiles(dir = SRC_DIR, prefix = ""): string[] {
  return readdirSync(path.join(dir, prefix), { withFileTypes: true }).flatMap((entry) => {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) return rel === "db" || rel === "test" ? [] : sourceFiles(dir, rel);
    return rel.endsWith(".ts") && !rel.endsWith(".test.ts") ? [rel] : [];
  });
}

describe("decoy rule drift", () => {
  it("only library/visibility.ts checks is_decoy in a query", () => {
    const offenders = sourceFiles().filter((file) => {
      if (file in DECOY_RULE_ALLOWED) return false;
      return DECOY_RULE.test(stripComments(readFileSync(path.join(SRC_DIR, file), "utf8")));
    });
    expect(
      offenders,
      "use visibleItems(profile)/visibleItemsSql(alias, profile)/notDecoy(profile)/decoyGate(request)",
    ).toEqual([]);
  });

  it("every allowance is still needed", () => {
    const unneeded = Object.keys(DECOY_RULE_ALLOWED).filter(
      (file) => !DECOY_RULE.test(stripComments(readFileSync(path.join(SRC_DIR, file), "utf8"))),
    );
    expect(unneeded).toEqual([]);
  });
});
