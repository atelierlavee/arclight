// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PICTURE_DEFAULT } from "@/lib/playerPrefs";
import { PictureControl } from "./PictureControl";

describe("PictureControl's Hide logo", () => {
  it("is left out when no logo was found", () => {
    render(<PictureControl picture={PICTURE_DEFAULT} open onToggle={() => {}} onChange={() => {}} />);
    expect(screen.queryByRole("switch", { name: /hide logo/i })).toBeNull();
  });

  it("shows the switch when a logo exists, and flips it", () => {
    const onChange = vi.fn();
    render(
      <PictureControl
        picture={PICTURE_DEFAULT}
        open
        onToggle={() => {}}
        onChange={() => {}}
        hideLogo={{ on: false, onChange }}
      />,
    );
    const toggle = screen.getByRole("switch", { name: /hide logo/i });
    expect(toggle).toHaveAttribute("aria-checked", "false");
    fireEvent.click(toggle);
    expect(onChange).toHaveBeenCalledWith(true);
  });
});
