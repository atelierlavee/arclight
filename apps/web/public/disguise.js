// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

// With the Focus timer up (src/lib/disguise.ts), a reload has to open as Focus
// before anything else loads, so the real name never shows in the tab bar or
// history even for a moment. Plain script, no imports: it runs before the app.
(function () {
  try {
    if (window.localStorage.getItem("arclight:tab-covered") !== "1") return;
    document.title = "Focus";
    var icon = document.querySelector("link[rel='icon']");
    if (icon) icon.setAttribute("href", "/focus.svg");
  } catch {
    // No storage: the real name it is.
  }
})();
