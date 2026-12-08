// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

// Puts the saved theme (src/lib/appearance.tsx) on <html> before the
// stylesheet paints, so a light-mode reload never flashes the dark page
// first. The app takes over once it loads. Plain script, no imports.
(function () {
  try {
    var saved = JSON.parse(window.localStorage.getItem("appearance") || "null");
    var mode = saved && saved.theme;
    var light =
      mode === "light" ||
      (mode === "system" && window.matchMedia("(prefers-color-scheme: light)").matches);
    var root = document.documentElement;
    if (saved && typeof saved.accentHue === "number") {
      root.setAttribute("data-accent", "");
      root.style.setProperty("--accent-hue", String(saved.accentHue));
    }
    if (!light) return;
    root.setAttribute("data-theme", "light");
    var meta = document.querySelector("meta[name='theme-color']");
    if (meta) meta.setAttribute("content", "#ffffff");
  } catch (e) {
    // No storage, or something odd stored: dark, the default.
  }
})();
