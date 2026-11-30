// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { classifyByExtension, mimeTypeFor, titleFromFilename } from "./classify.js";

describe("classifyByExtension", () => {
  it("recognises video and photo extensions regardless of case", () => {
    expect(classifyByExtension("/m/a.mp4")).toBe("video");
    expect(classifyByExtension("/m/a.MKV")).toBe("video");
    expect(classifyByExtension("/m/a.jpg")).toBe("photo");
    expect(classifyByExtension("/m/a.HEIC")).toBe("photo");
  });

  it("skips anything else rather than throwing", () => {
    expect(classifyByExtension("/m/notes.txt")).toBeNull();
    expect(classifyByExtension("/m/no-extension")).toBeNull();
  });
});

describe("titleFromFilename", () => {
  it("tidies a plain name", () => {
    expect(titleFromFilename("/m/some_file name.mp4")).toBe("some file name");
    expect(titleFromFilename("/m/Lana Rhodes - Over Easy.mp4")).toBe("Lana Rhodes Over Easy");
  });

  it("keeps hyphenated words", () => {
    expect(titleFromFilename("/m/X-Art Once A Year.mp4")).toBe("X-Art Once A Year");
  });

  it("cuts a release name at its quality words", () => {
    expect(titleFromFilename("/m/BlackedRaw.20.02.13.Little.Caprice.Main.Event.XXX.1080p.MP4-GROUP.mp4")).toBe(
      "BlackedRaw 20 02 13 Little Caprice Main Event",
    );
    expect(titleFromFilename("/m/main_event_2160p_x265.mkv")).toBe("main event");
  });

  it("drops a bracketed site tag", () => {
    expect(titleFromFilename("/m/[site.com] Main Event.mp4")).toBe("Main Event");
  });

  it("never comes back empty", () => {
    expect(titleFromFilename("/m/1080p.mp4")).toBe("1080p");
    expect(titleFromFilename("/m/xk3_92jd.mp4")).toBe("xk3 92jd");
  });

  it("reads nothing else into the name", () => {
    // The old declared-name convention is just text now.
    expect(titleFromFilename("/m/[Vixen] Alice - 02.15.2020 - Real Title.mp4")).toBe("Alice 02 15 2020 Real Title");
  });
});

describe("mimeTypeFor", () => {
  it("maps known extensions and falls back to octet-stream", () => {
    expect(mimeTypeFor("/m/a.mp4")).toBe("video/mp4");
    expect(mimeTypeFor("/m/a.unknown")).toBe("application/octet-stream");
  });
});
