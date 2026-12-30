// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

/**
 * Routes only the owner profile may use, as "METHOD /route/pattern".
 *
 * Central and declarative on purpose, like the guard's public allow-list: a
 * per-handler `if (!isOwner)` is one forgotten line away from a housemate's
 * profile deleting library folders. The guard matches these against the
 * route pattern (request.routeOptions.url), so a query string or an
 * alternative spelling of the path cannot slip past an entry.
 *
 * The rule of thumb: the owner manages the library and the site; every
 * profile manages its own history, favourites, ratings, fire marks,
 * privacy password and appearance. api/ownerRoutes.test.ts makes every
 * non-GET route appear either here or in PROFILE_ROUTES with a reason, so a
 * new route cannot be added without someone deciding which it is.
 */
export const OWNER_ONLY_ROUTES: ReadonlySet<string> = new Set([
  // Account — one login shared by every profile, so the owner holds it.
  "PATCH /api/auth/account",
  "POST /api/auth/password",
  // The authenticator app can reset that login's password, so it is the owner's too.
  "GET /api/auth/totp",
  "POST /api/auth/totp/setup",
  "POST /api/auth/totp/enable",
  "POST /api/auth/totp/disable",

  // The library map's layout is shared: naming its regions and laying it
  // out again change it for everyone.
  "PATCH /api/map/regions/:id",
  "POST /api/map/rebuild",

  // Activity log: library-wide history, and it names what everyone did.
  "GET /api/activity",
  "DELETE /api/activity",

  // Backups hold every profile's data; restoring replaces all of it.
  "GET /api/backups",
  "GET /api/backups/:name",
  "POST /api/backups",
  "DELETE /api/backups/:name",
  "POST /api/backups/:name/restore",
  "POST /api/backups/:name/verify",

  // Folders, scans, cleanup, cache, missing manager.
  "POST /api/library/roots",
  "DELETE /api/library/roots/:id",
  "GET /api/library/cleanup",
  "POST /api/library/cleanup",
  "GET /api/library/cache",
  "POST /api/library/cache/clear",
  "POST /api/scan",
  // Sync renames files on disk; its plan lists every approved video's name.
  "GET /api/sync/plan",
  "POST /api/sync",
  "GET /api/missing",
  // The folder layout on disk, as the scanner found it.
  "GET /api/disk/tree",
  "GET /api/disk/files",
  "GET /api/disk/videos",
  "POST /api/missing/forget",
  "POST /api/missing/forget-all",

  // Inbox triage is library-wide state (media_items.triaged_at).
  "POST /api/inbox/triage",
  "POST /api/inbox/triage-all",
  "POST /api/inbox/untriage",

  // Site settings: hero, scan interval, LAN exposure.
  "PATCH /api/settings",

  // StashDB lookups, which spend the owner's API key.
  "GET /api/stashdb",
  "GET /api/stashdb/performers",
  "GET /api/stashdb/scenes",
  "GET /api/stashdb/scenes/:sceneId",
  "GET /api/stashdb/performers/:stashdbId",
  "POST /api/performers/:id/stashdb",
  "POST /api/media-items/:id/sync",
  "POST /api/stashdb/releases/check",
  "POST /api/stashdb/missing/refresh",
  "POST /api/stashdb/performers/:stashdbId/follow",
  "GET /api/stashdb/studios",
  "POST /api/studios/:id/stashdb",

  // Metadata and artwork.
  "PUT /api/media-items/:id/performers",
  "PUT /api/media-items/:id/tags",
  "PATCH /api/tags/:id",
  "PUT /api/media-items/:id/organised",
  // Where the action starts is shared by every profile, like the details.
  "PUT /api/media-items/:id/action-start",
  // So is whether its watermark is cropped off, for a video and a studio.
  "PUT /api/media-items/:id/hide-logo",
  "POST /api/studios",
  "PATCH /api/studios/:id",
  "POST /api/media-items/:id/thumbnail",
  "DELETE /api/media-items/:id/thumbnail",
  "PATCH /api/albums/:id",
  "POST /api/series",
  "POST /api/series/:id/cover",
  "DELETE /api/series/:id/cover",
  "PATCH /api/performers/:id",
  "POST /api/performers/:id/image",
  "DELETE /api/performers/:id/image",

  // Collections are shared; the owner curates them.
  "POST /api/collections",
  "DELETE /api/collections/:id",
  "POST /api/collections/:id/items",
  "DELETE /api/collections/:id/items/:mediaItemId",
  "PUT /api/collections/:id/items/reorder",

  // Profile management.
  "POST /api/profiles",
  "DELETE /api/profiles/:id",
  "POST /api/profiles/:id/reset-secrets",
  // The decoy password — what it opens must stay the owner's decision.
  "GET /api/auth/decoy",
  "PUT /api/auth/decoy",
  "DELETE /api/auth/decoy",
]);

/**
 * Non-GET routes every profile may use, each with why. Not consulted by the
 * guard (anything absent from OWNER_ONLY_ROUTES is allowed); it exists so
 * the classification test can tell "decided: per profile" from "nobody
 * thought about it".
 */
export const PROFILE_ROUTES: Readonly<Record<string, string>> = {
  "POST /api/taste/dismissals": "per profile: this profile's own \"Not for me\" on a suggestion",
  "DELETE /api/taste/dismissals/:id": "per profile: takes back this profile's own \"Not for me\"",
  "POST /api/taste/reset": "per profile: starts this profile's own taste over",
  "PUT /api/taste/mood": "per profile: chooses tonight's mood for this profile's own picks",
  "POST /api/taste/moods": "per profile: adds one of this profile's own moods",
  "PATCH /api/taste/moods/:id": "per profile: edits or moves one of this profile's own moods",
  "DELETE /api/taste/moods/:id": "per profile: deletes one of this profile's own moods",
  "POST /api/progress/ack": "per profile: marks this profile's rank and season moments as seen",
  "POST /api/progress/stopped-on-time": "per profile: this profile's daily Sin for stopping when its session timer ran out",
  "POST /api/progress/finish": "per profile: chooses one of this profile's unlocked accent finishes",
  "POST /api/auth/setup": "public: first-run setup, before any profile exists",
  "POST /api/auth/login": "public: signing in comes before picking a profile",
  "POST /api/auth/recover": "public: resetting a forgotten password comes before signing in",
  "POST /api/auth/recover/code": "public: asks the server for a reset code, which it only writes to its own log and disk",
  "POST /api/auth/logout": "anyone may sign out",
  "POST /api/webauthn/login/options": "public: passkey sign-in",
  "POST /api/webauthn/login": "public: passkey sign-in",
  "POST /api/webauthn/register/options": "registers a passkey for the current profile (PIN or account password proof)",
  "POST /api/webauthn/register": "registers a passkey for the current profile",
  "POST /api/webauthn/auth/options": "unlocks the current profile's privacy with its own passkey",
  "POST /api/webauthn/auth": "unlocks the current profile's privacy with its own passkey",
  "DELETE /api/webauthn/credentials/:id": "a profile removes its own passkeys (owner: any)",
  "POST /api/webauthn/desktop/login/options": "public: Touch ID sign-in in the Mac app",
  "POST /api/webauthn/desktop/login": "public: Touch ID sign-in in the Mac app",
  "POST /api/webauthn/desktop/register/options": "enrols Touch ID for the current profile (PIN or account password proof)",
  "POST /api/webauthn/desktop/register": "enrols Touch ID for the current profile",
  "POST /api/webauthn/desktop/auth/options": "unlocks the current profile's privacy with its own Touch ID",
  "POST /api/webauthn/desktop/auth": "unlocks the current profile's privacy with its own Touch ID",
  "POST /api/profiles/:id/select": "picking who is watching (PIN-checked)",
  "POST /api/profiles/deselect": "back to the picker",
  "PATCH /api/profiles/:id": "self may rename/recolour; anyone else's is checked in the handler (owner)",
  "PUT /api/profiles/:id/pin": "self with current PIN, or owner with the account password",
  "PUT /api/appearance": "per-profile appearance",
  "PUT /api/auth/private-viewing": "turns private viewing on or off for this session only",
  "PUT /api/browser-state": "per-profile copy of the browser's pins, searches and recents",
  "PUT /api/privacy/password": "per-profile privacy password",
  "POST /api/privacy/unlock": "per-profile privacy unlock",
  "POST /api/privacy/lock": "locks this session's own privacy unlock (panic key, auto-lock)",
  "PUT /api/media-items/:id/playback": "per-profile watch progress",
  "PUT /api/media-items/:id/watched": "per-profile watched state",
  "PUT /api/media-items/:id/watch-later": "per-profile Watch Later list",
  "PUT /api/media-items/:id/note": "per-profile private note",
  "PUT /api/performers/:id/note": "per-profile private note on a muse",
  "PUT /api/performers/:id/follow": "per-profile following",
  "PUT /api/studios/:id/follow": "per-profile following",
  "DELETE /api/continue-watching": "per-profile history",
  "POST /api/media-items/:id/transcodes": "per-profile on-demand video playback",
  "DELETE /api/transcodes/:sessionId": "stops this profile's temporary video transcode",
  "POST /api/media-items/:id/fire-marks": "per-profile fire marks",
  "DELETE /api/fire-marks/:id": "per-profile fire marks",
  "POST /api/media-items/:id/cuts": "per-profile cuts",
  "PUT /api/cuts/:id": "per-profile cuts",
  "DELETE /api/cuts/:id": "per-profile cuts",
  "POST /api/achievements/unlock": "per-profile trophies",
  "POST /api/muse/reroll": "redraws this profile's own muse of the week",
  "POST /api/muse/pick": "chooses this profile's own muse of the week",
  "POST /api/media-items/:id/o": "per-profile O-counter",
  "PUT /api/media-items/:id/chapters/favorite": "per-profile favourite chapters",
  "PUT /api/cover": "the cover app's notes, which the decoy and the panic key show; holds nothing of the library",
  "DELETE /api/media-items/:id/o": "per-profile O-counter undo",
  "POST /api/ai/ask": "per profile: asks the chatbot as this profile; saves to this profile's own chats",
  "PATCH /api/ai/chats/:id": "per profile: renames one of this profile's own chats",
  "DELETE /api/ai/chats/:id": "per profile: deletes one of this profile's own chats",
  "DELETE /api/ai/chats": "per profile: deletes all of this profile's own chats",
  "PUT /api/ai/chats/:id/actions": "per profile: records a confirmed or cancelled suggestion in this profile's own chat",
  "POST /api/ai/memories": "per profile: adds a line to what Ask remembers about this profile",
  "PUT /api/ai/memories/:id": "per profile: changes one of this profile's own Ask memories",
  "DELETE /api/ai/memories/:id": "per profile: deletes one of this profile's own Ask memories",
  "DELETE /api/ai/memories": "per profile: clears this profile's own Ask memories",
  "PUT /api/ai/settings": "per profile: how long this profile's chats are kept",
  "PATCH /api/media-items/:id":
    "mixed: isFavorite/rating are per profile; every metadata field is refused for non-owners in the handler (OWNER_FIELDS)",
};

/**
 * Routes a signed-in session may use before picking a profile. Everything
 * else answers 409 profile_required until one is picked.
 */
export const PROFILE_OPTIONAL_ROUTES: ReadonlySet<string> = new Set([
  "GET /api/auth/status",
  "POST /api/auth/logout",
  "GET /api/profiles",
  "POST /api/profiles/:id/select",
]);

/**
 * The only routes a decoy sign-in may reach (see auth/decoy.ts). Everything
 * else answers 404, so a route added later stays out of the decoy's reach
 * until someone decides it is safe — the same deny-by-default as the guard.
 *
 * What is here is what the app needs to draw an empty library and let the
 * person at the keyboard poke around without errors. Each read is checked by
 * api/decoy.test.ts against a seeded library: nothing real may appear in it.
 * Reads that would show library-wide names regardless of items are answered
 * by DECOY_EMPTY_RESPONSES instead of their handler. Every key there must be
 * in this set too (the test checks).
 */
export const DECOY_ROUTES: ReadonlySet<string> = new Set([
  "GET /api/auth/status",
  "POST /api/auth/logout",
  "PUT /api/auth/private-viewing",
  "GET /api/profiles",
  "POST /api/profiles/deselect",
  "GET /api/appearance",
  "PUT /api/appearance",
  "GET /api/browser-state",
  "PUT /api/browser-state",
  "GET /api/privacy",
  "PUT /api/privacy/password",
  "POST /api/privacy/unlock",
  "POST /api/privacy/lock",
  "GET /api/achievements",
  // Quests and the channel dial, both empty for a decoy (below).
  "GET /api/quests",
  "GET /api/channels",
  // Ranks and seasons, answered as hidden for a decoy (below).
  "GET /api/progress",
  // Muse of the week and the Feed's moments, both empty for a decoy (below).
  "GET /api/muse",
  "GET /api/muse/current",
  "GET /api/muse/history",
  "GET /api/feed/moments",
  "POST /api/achievements/unlock",
  "GET /api/webauthn/credentials",
  "GET /api/settings",
  "GET /api/media-items",
  "GET /api/media-items/:id",
  "GET /api/continue-watching",
  "GET /api/hero-items",
  "GET /api/daily-pick",
  "GET /api/timeline",
  "GET /api/search/suggestions",
  "GET /api/search/meaning",
  "GET /api/search/visual",
  "GET /api/photos/:id/similar",
  "GET /api/photos/:id/moment",
  "GET /api/media-items/:id/similar-moments",
  "GET /api/media-items/:id/matching-photos",
  "GET /api/taste",
  "GET /api/taste/picks",
  "GET /api/taste/surprise",
  // No moods for a decoy (below): their tags are the owner's library.
  "GET /api/taste/moods",
  "GET /api/map",
  "GET /api/map/highlight",
  // Answered "no Ask" below: the decoy never reaches the chatbot or any chat.
  "GET /api/ai/status",
  "GET /api/categories",
  "GET /api/collections",
  "GET /api/performers",
  "GET /api/performers/network",
  "GET /api/studios",
  "GET /api/tags",
  "GET /api/series",
  "GET /api/series/suggestions",
  "GET /api/albums",
  "GET /api/stats",
  "GET /api/insights",
  "GET /api/following",
  "GET /api/following/feed",
  "GET /api/following/summary",
  "GET /api/following/stats",
  "GET /api/following/suggestions",
  "GET /api/following/tags",
  "GET /api/following/upcoming",
  "GET /api/best-bits",
  "GET /api/moments",
  "GET /api/stashdb/releases",
  "GET /api/stashdb/missing",
  "GET /api/stashdb/missing/summary",
  "GET /api/stashdb/calendar",
  "GET /api/stashdb/suggested-performers",
  // The cover app: what the decoy opens instead of an empty library.
  "GET /api/cover",
  "PUT /api/cover",
]);

/**
 * Decoy reads answered with a fixed empty body instead of their handler,
 * because the handler lists things (names, folders) that exist whether or not
 * any video is visible. Filled in from what api/decoy.test.ts finds.
 */
export const DECOY_EMPTY_RESPONSES: Readonly<Record<string, unknown>> = {
  // A decoy has no favourites and no history; an empty reel, not a 404.
  "GET /api/best-bits": { clips: [] },
  // Channels' Moments view: an empty feed, for the same reason.
  "GET /api/moments": { moments: [] },
  // A decoy has no history to set quests from, and the channel names would be
  // the owner's categories and follows.
  "GET /api/quests": { week: null, start: null, ends: null, quests: [], fresh: [], weeksCleared: 0 },
  "GET /api/channels": { channels: [] },
  // A rank of any kind would say somebody has been here.
  "GET /api/progress": { hidden: true },
  // A decoy follows and favourites no one, so has no muse and no moments.
  "GET /api/muse": { muse: null },
  "GET /api/muse/current": { performerId: null, week: null },
  "GET /api/muse/history": { muses: [] },
  "GET /api/feed/moments": { moments: [] },
  "GET /api/stashdb/releases": { configured: false, checkedAt: null, releases: [], unlinked: [] },
  // Names the owner's performers; a decoy has none.
  "GET /api/stashdb/missing": { configured: false, checkedAt: null, total: 0, performers: [] },
  "GET /api/stashdb/missing/summary": { count: 0, newest: null },
  "GET /api/stashdb/calendar": { configured: false, following: false, scenes: [] },
  "GET /api/stashdb/suggested-performers": { performers: [] },
  // Each lists every name, including those with no visible video.
  "GET /api/performers": { performers: [] },
  "GET /api/studios": { studios: [] },
  "GET /api/tags": { tags: [] },
  "GET /api/collections": { collections: [] },
  // Lists every category, even ones with no visible video, so a decoy
  // would see the owner's categories on the home page.
  "GET /api/categories": { categories: [] },
  // "Switch profile" in the menu: a no-op, so it neither errors (which would
  // look odd) nor reaches the real picker. The app simply stays put.
  "POST /api/profiles/deselect": { ok: true },
  // Matches performer and studio names directly.
  "GET /api/search/suggestions": { performers: [], studios: [], items: [] },
  // Already empty for the decoy through visibleItems, but answered here so
  // the model is never even asked: what the decoy types goes nowhere.
  "GET /api/search/meaning": { items: [] },
  // No Ask tab for the decoy; every other /api/ai route is a 404 for it.
  "GET /api/search/visual": { photos: [], moments: [] },
  "GET /api/photos/:id/similar": { photos: [] },
  "GET /api/photos/:id/moment": { available: false, moment: null, reason: "noVideo" },
  "GET /api/media-items/:id/similar-moments": { moments: [], reason: "nothing" },
  "GET /api/media-items/:id/matching-photos": { photos: [], reason: "nothing" },
  "GET /api/taste": {
    ready: false,
    signals: { rated: 0, os: 0, fired: 0, finished: 0, dismissed: 0 },
    muses: [],
    tags: [],
    studios: [],
    parts: { meaning: false, picture: false },
    dismissed: [],
    resetAt: null,
    moods: [],
  },
  "GET /api/taste/picks": { ready: false, items: [], mood: null },
  "GET /api/taste/surprise": { ready: false, item: null, mood: null },
  "GET /api/taste/moods": { moods: [], active: null, until: null },
  "GET /api/map": { ready: false, building: false, builtAt: null, source: null, canEdit: false, points: [], regions: [] },
  "GET /api/map/highlight": { matches: [], match: null, ids: [] },
  "GET /api/ai/status": { ask: false, model: null, saving: false, visual: false },
};

export const routeKey = (method: string, url: string) => `${method} ${url}`;
