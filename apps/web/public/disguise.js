// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

// Puts the app's disguise (src/lib/disguise.ts) on the tab before anything
// else loads, so the real name never shows in the tab bar or history even for
// a moment. Plain script, no imports: it runs before the app does.
(function () {
  try {
    var saved = JSON.parse(window.localStorage.getItem("arclight:disguise") || "null");
    if (!saved || typeof saved.name !== "string" || typeof saved.icon !== "string") return;
    document.title = saved.name;
    var icon = document.querySelector("link[rel='icon']");
    if (icon) {
      icon.setAttribute("href", saved.icon);
      icon.setAttribute("type", "image/svg+xml");
    }
  } catch (e) {
    // No storage, or something odd stored: the real name it is.
  }
})();
