// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { fireEvent, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { usePlayerKeyboard, type PlayerKeyboardOptions } from "./usePlayerKeyboard";

function mount(extra: Partial<PlayerKeyboardOptions>) {
  const video = document.createElement("video");
  document.body.append(video);
  renderHook(() =>
    usePlayerKeyboard({ mode: "playing", videoRef: { current: video }, skipSeconds: { current: 10 }, ...extra } as PlayerKeyboardOptions),
  );
  return video;
}

it("V opens More like this moment, from the page or the focused video, but ⌘V doesn't", () => {
  const toggleSimilarMoments = vi.fn();
  const video = mount({ toggleSimilarMoments });
  fireEvent.keyDown(document.body, { key: "v" });
  fireEvent.keyDown(video, { key: "v" });
  expect(toggleSimilarMoments).toHaveBeenCalledTimes(2);
  fireEvent.keyDown(document.body, { key: "v", metaKey: true });
  expect(toggleSimilarMoments).toHaveBeenCalledTimes(2);
});

it("V does nothing where it isn't offered", () => {
  mount({ toggleSimilarMoments: undefined });
  expect(() => fireEvent.keyDown(document.body, { key: "v" })).not.toThrow();
});
