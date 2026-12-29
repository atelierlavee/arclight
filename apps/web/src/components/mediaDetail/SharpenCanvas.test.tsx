// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

const sharpener = vi.hoisted(() => ({ make: vi.fn(), draw: vi.fn(), dispose: vi.fn() }));
vi.mock("@/lib/sharpen/renderer", () => ({ createSharpener: sharpener.make, videoPrimaries: () => "smpte170m" }));

import { PICTURE_DEFAULT } from "@/lib/playerPrefs";
import { PictureControl } from "./PictureControl";
import { SharpenCanvas } from "./SharpenCanvas";

let frame: ((now: number, meta: { presentedFrames: number }) => void) | undefined;
beforeEach(() => {
  vi.clearAllMocks();
  sharpener.draw.mockImplementation(() => {});
  sharpener.make.mockReturnValue({ draw: sharpener.draw, dispose: sharpener.dispose });
  frame = undefined;
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(960);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(540);
  Object.defineProperties(window.screen, { width: { value: 1920, configurable: true }, height: { value: 1080, configurable: true } });
});

function mount(hidden = false) {
  const video = Object.assign(document.createElement("video"), {
    requestVideoFrameCallback: vi.fn((run: typeof frame) => { frame = run; return 7; }),
    cancelVideoFrameCallback: vi.fn(),
  });
  Object.defineProperties(video, { readyState: { value: 4 }, videoWidth: { value: 640 }, videoHeight: { value: 480 } });
  const onFailed = vi.fn();
  const onTooSlow = vi.fn();
  const props = { videoRef: { current: video }, style: { filter: "contrast(120%)" }, onFailed, onTooSlow };
  const view = render(<SharpenCanvas {...props} hidden={hidden} />);
  return { video, onFailed, onTooSlow, ...view, again: (h: boolean) => view.rerender(<SharpenCanvas {...props} hidden={h} />) };
}

it("draws at the size the video is shown, takes no clicks, and hides to compare", () => {
  const { video, again, unmount } = mount();
  expect(sharpener.draw).toHaveBeenCalledWith(video, { width: 640, height: 480 }, { width: 720, height: 540 }, "smpte170m");
  const canvas = screen.getByTestId("sharpen");
  expect(canvas).toHaveStyle({ opacity: "1", filter: "contrast(120%)" });
  expect(canvas).toHaveClass("pointer-events-none");
  again(true);
  expect(canvas).toHaveStyle({ opacity: "0" });
  unmount();
  expect(video.cancelVideoFrameCallback).toHaveBeenCalledWith(7);
  expect(sharpener.dispose).toHaveBeenCalled();
});

it("gives way to the original without WebGL, or once it is lost", () => {
  sharpener.make.mockReturnValueOnce(null);
  expect(mount().onFailed).toHaveBeenCalledOnce();
  document.body.innerHTML = "";
  const { onFailed } = mount();
  fireEvent(screen.getByTestId("sharpen"), new Event("webglcontextlost"));
  expect(onFailed).toHaveBeenCalledOnce();
});

it("says so when it can't keep up", () => {
  const { onTooSlow } = mount();
  act(() => {
    for (let i = 1; i <= 200; i++) frame?.(0, { presentedFrames: i * 3 });
  });
  expect(onTooSlow).toHaveBeenCalledOnce();
});

it("the Picture panel switches it, and compares only for as long as it's held", () => {
  const onChange = vi.fn();
  const onCompare = vi.fn();
  render(
    <PictureControl picture={PICTURE_DEFAULT} open onToggle={vi.fn()} onChange={vi.fn()} sharpen={{ on: true, note: "On", onChange, onCompare }} />,
  );
  const hold = screen.getByRole("button", { name: /hold to compare/i });
  fireEvent.pointerDown(hold);
  expect(onCompare).toHaveBeenLastCalledWith(true);
  fireEvent.pointerUp(hold);
  expect(onCompare).toHaveBeenLastCalledWith(false);
  fireEvent.click(screen.getByLabelText(/Sharpen low-res videos/));
  expect(onChange).toHaveBeenCalledWith(false);
});
