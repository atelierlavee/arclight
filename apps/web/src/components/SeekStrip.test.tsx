// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { SeekStrip } from "./SeekStrip";

const flat = () => new Array<number>(50).fill(0);

function strip(props: Partial<React.ComponentProps<typeof SeekStrip>> = {}) {
  return render(
    <SeekStrip
      duration={100}
      currentTime={0}
      sprite={undefined}
      visible
      onSeek={() => {}}
      {...props}
    />,
  );
}

describe("SeekStrip best part", () => {
  it("offers the button once a part has been replayed", async () => {
    const heatmap = flat();
    heatmap[20] = 5;
    const onJumpToBest = vi.fn();
    strip({ heatmap, onJumpToBest });

    await userEvent.click(screen.getByRole("button", { name: /best part/i }));
    expect(onJumpToBest).toHaveBeenCalledTimes(1);
  });

  it("hides the button when nothing has been replayed", () => {
    strip({ heatmap: flat(), onJumpToBest: () => {} });
    expect(screen.queryByRole("button", { name: /best part/i })).toBeNull();
  });

  it("hides the button when there is no handler", () => {
    const heatmap = flat();
    heatmap[20] = 5;
    strip({ heatmap });
    expect(screen.queryByRole("button", { name: /best part/i })).toBeNull();
  });
});

describe("SeekStrip predicted heat", () => {
  const guess = () => flat().map((_, i) => (i > 30 ? 90 : 10));

  it("offers a likely best part and a dashed guess before anything is replayed", async () => {
    const onJumpToBest = vi.fn();
    strip({ heatmap: flat(), predicted: guess(), onJumpToBest });
    await userEvent.click(screen.getByRole("button", { name: "Likely best part" }));
    expect(onJumpToBest).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("predicted-heat")).toBeInTheDocument();
  });

  it("gives way to real replays", () => {
    const heatmap = flat();
    heatmap[20] = 5;
    strip({ heatmap, predicted: guess(), onJumpToBest: () => {} });
    expect(screen.getByRole("button", { name: "Best part" })).toBeInTheDocument();
    expect(screen.queryByTestId("predicted-heat")).toBeNull();
  });
});

describe("SeekStrip heatmap curve", () => {
  /** The curve's points, read back from the end of each segment of its path. */
  function curvePoints(container: HTMLElement): [number, number][] {
    const line = container.querySelector("svg path[fill='none']");
    const d = line?.getAttribute("d") ?? "";
    const start = /^M([\d.]+),([\d.]+)/.exec(d);
    const ends = [...d.matchAll(/ ([\d.]+),([\d.]+)(?= C|$)/g)];
    return [
      ...(start ? [[Number(start[1]), Number(start[2])] as [number, number]] : []),
      ...ends.map((m) => [Number(m[1]), Number(m[2])] as [number, number]),
    ];
  }

  it("lies flat on the bar where nothing was watched and peaks at the most-watched part", () => {
    const heatmap = flat();
    heatmap[3] = 4;
    heatmap[4] = 2;
    const { container } = strip({ heatmap });
    const points = curvePoints(container);

    expect(points).toHaveLength(50);
    expect(points[0][1]).toBe(100);
    expect(points[3][1]).toBeCloseTo(8);
    expect(points[4][1]).toBeCloseTo(54);
    expect(points[20][1]).toBe(100);
  });
});

describe("SeekStrip fire marks", () => {
  it("draws the fire strip once something is marked hot", () => {
    const fire = flat();
    fire[10] = 1;
    strip({ fire });
    expect(screen.getByTestId("fire-strip")).toBeInTheDocument();
  });

  it("draws nothing with no marks", () => {
    strip({ fire: flat() });
    expect(screen.queryByTestId("fire-strip")).toBeNull();
  });
});
