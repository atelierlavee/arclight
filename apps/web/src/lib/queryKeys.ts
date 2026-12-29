// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

/**
 * Every React Query cache key the app uses, in one place.
 *
 * Spell keys through this factory — never inline. A key written by hand in a
 * mutation drifts from the one the query actually uses (a rename here, a
 * typo there) and the invalidation silently refreshes nothing: that is how
 * the bulk bar went on invalidating ["stats"] long after the library stats
 * had moved to ["library-stats"]. A static test (queryKeys.test.ts) fails on
 * any inline `queryKey: [` or inline array handed to the query client.
 *
 * Keys are hierarchical, and a shorter key is a *prefix* of the longer ones
 * under it: React Query's invalidateQueries / removeQueries / cancelQueries
 * match by prefix, so `qk.mediaItem.all` (["media-item"]) hits every
 * `qk.mediaItem.detail(id)`, and `qk.mediaItems.all` hits every grid and home
 * row. Use the `all` (or bare) key to invalidate a family; use the full key
 * for useQuery and for get/setQueryData, which match exactly.
 *
 * The array values are the wire format of the cache — changing one is a
 * behaviour change, not a refactor.
 */

/** An id as it reaches a key: route params arrive as strings, rows as numbers. */
type Id = number | string | null | undefined;

export const qk = {
  /** Lists of items: the library grid and every home row. */
  mediaItems: {
    all: ["media-items"] as const,
    /** One reel of the Browse landing, by its list query string. Under
        media-items so a favourite or watched toggle refreshes it too. */
    browseReel: (query: string) => ["media-items", "browse-reel", query] as const,
    /** The library grid; every filter must be in here or results leak across filters. */
    grid: (f: {
      tag: unknown;
      performer: unknown;
      studio: unknown;
      kind: unknown;
      q: unknown;
      sort: unknown;
      year: unknown;
      filters: string;
      month: unknown;
      seed: unknown;
      /** The page, for a numbered pager; left out by an infinite grid. */
      page?: unknown;
    }) =>
      [
        "media-items",
        f.tag,
        f.performer,
        f.studio,
        f.kind,
        f.q,
        f.sort,
        f.year,
        f.filters,
        f.month,
        f.seed,
        f.page ?? null,
      ] as const,
    recent: ["media-items", "recent"] as const,
    favorites: ["media-items", "favorites"] as const,
    watchLater: ["media-items", "watch-later"] as const,
    following: ["media-items", "following"] as const,
    // Under media-items so that watching, favouriting or (un)following —
    // all of which invalidate media-items — refresh it too.
    followingFeed: (filter: unknown) => ["media-items", "following-feed", filter] as const,
    recentlyPlayed: ["media-items", "recently-played"] as const,
    mostPlayed: ["media-items", "most-played"] as const,
    unwatched: ["media-items", "unwatched"] as const,
    heroPicker: ["media-items", "hero-picker"] as const,
    homeCollage: ["media-items", "home-collage"] as const,
    randomPicks: (seed: unknown) => ["media-items", "random-picks", seed] as const,
    /** Home's mood picker: a shuffle of one tag's videos. */
    mood: (tag: string, seed: number) => ["media-items", "mood", tag, seed] as const,
    tagRow: (tag: string) => ["media-items", "tag-row", tag] as const,
  },
  /** One item's full detail, as the modal shows it. */
  mediaItem: {
    all: ["media-item"] as const,
    detail: (id: Id) => ["media-item", id] as const,
  },
  collectionItems: {
    all: ["collection-items"] as const,
    /** A collection's own grid (infinite query). */
    list: (collectionId: Id) => ["collection-items", collectionId] as const,
    /** A collection's row on the home page. */
    row: (collectionId: Id) => ["collection-items", "row", collectionId] as const,
  },
  collections: ["collections"] as const,
  /** Ask in ⌘K: whether it's offered, this profile's saved chats, and how long they're kept. */
  ai: {
    all: ["ai"] as const,
    status: ["ai", "status"] as const,
    chats: ["ai", "chats"] as const,
    chat: (id: Id) => ["ai", "chat", id] as const,
    settings: ["ai", "settings"] as const,
    memories: ["ai", "memories"] as const,
    positions: ["ai", "positions"] as const,
  },
  continueWatching: ["continue-watching"] as const,
  /** Following, managed from the feed: who is followed, and who might be. */
  following: {
    all: ["following"] as const,
    list: ["following", "list"] as const,
    suggestions: ["following", "suggestions"] as const,
    stats: ["following", "stats"] as const,
    tags: ["following", "tags"] as const,
    upcoming: ["following", "upcoming"] as const,
  },
  /**
   * The Mac app's menu bar panel (pages/CompanionPage.tsx). Its own keys:
   * it runs in a window of its own and drops all of them when it closes.
   */
  companion: {
    all: ["companion"] as const,
    muse: ["companion", "muse"] as const,
    progress: ["companion", "progress"] as const,
    quests: ["companion", "quests"] as const,
    inbox: ["companion", "inbox"] as const,
    scan: ["companion", "scan"] as const,
    resume: ["companion", "resume"] as const,
    dropsSummary: ["companion", "drops-summary"] as const,
    drops: ["companion", "drops"] as const,
    search: (q: string) => ["companion", "search", q] as const,
  },
  /** The bell's count of new videos from who this profile follows. */
  followingSummary: ["following-summary"] as const,
  heroItems: ["hero-items"] as const,
  /** Muse of the week: the takeover, who it is (badges), who could be, and past muses. */
  muse: {
    all: ["muse"] as const,
    week: (week: string) => ["muse", "week", week] as const,
    current: ["muse", "current"] as const,
    candidates: ["muse", "candidates"] as const,
    history: ["muse", "history"] as const,
  },
  /** The Feed's moments: birthdays, first-scene anniversaries, milestones, new sets, the muse. */
  feedMoments: (today: string) => ["feed-moments", today] as const,
  /** Every day's moments, for invalidating after the muse changes. */
  feedMomentsAll: ["feed-moments"] as const,
  /** The settings page's editor for the home banner: the picked videos' titles, and its search. */
  homeBanner: {
    picked: ["home-banner", "picked"] as const,
    search: (term: string) => ["home-banner", "search", term] as const,
  },
  dailyPick: {
    all: ["daily-pick"] as const,
    forSeed: (seed: unknown) => ["daily-pick", seed] as const,
  },
  /** The library map (lib/mapApi.ts): the layout, and what a search lights up. */
  map: {
    all: ["map"] as const,
    layout: ["map", "layout"] as const,
    highlight: (q: string) => ["map", "highlight", q] as const,
  },
  /** The taste engine: Home's picks and what it has learned (lib/tasteApi.ts). */
  taste: {
    all: ["taste"] as const,
    picks: ["taste", "picks"] as const,
    learned: ["taste", "learned"] as const,
    /** The profile's moods and tonight's (lib/tasteApi.ts); under `all`, so choosing one refreshes the picks too. */
    moods: ["taste", "moods"] as const,
  },
  relatedItems: {
    all: ["related-items"] as const,
    forItem: (id: Id) => ["related-items", id] as const,
  },
  searchSuggestions: {
    all: ["search-suggestions"] as const,
    forQuery: (q: string) => ["search-suggestions", q] as const,
  },
  searchMeaning: {
    all: ["search-meaning"] as const,
    forQuery: (q: string) => ["search-meaning", q] as const,
  },
  /** Visual search: photos and moments by what the picture shows. */
  searchVisual: {
    all: ["search-visual"] as const,
    forQuery: (q: string) => ["search-visual", q] as const,
    similarPhotos: (id: Id) => ["search-visual", "similar-photos", id] as const,
    photoHasVideo: (id: Id) => ["search-visual", "photo-has-video", id] as const,
    similarMoments: (id: Id, atSeconds: number, performerId: number | null) =>
      ["search-visual", "similar-moments", id, atSeconds, performerId] as const,
    matchingPhotos: (id: Id, atSeconds: number) => ["search-visual", "matching-photos", id, atSeconds] as const,
  },
  timeline: ["timeline"] as const,
  playSurface: {
    all: ["play-surface"] as const,
    list: (source: unknown, ids: readonly number[] | undefined) =>
      ["play-surface", source, ids] as const,
  },

  /** Per-item media the detail modal loads under the item's id. */
  gallery: (id: Id) => ["gallery", id] as const,
  markers: (id: Id) => ["markers", id] as const,
  heatmap: (id: Id) => ["heatmap", id] as const,
  fireMarks: (id: Id) => ["fire-marks", id] as const,
  cuts: (id: Id) => ["cuts", id] as const,
  /** The peep wall's draw for one visit. */
  peepWall: (seed: number) => ["peep-wall", seed] as const,
  scrubSprite: (id: Id) => ["scrub-sprite", id] as const,
  subtitles: (id: Id) => ["subtitles", id] as const,
  castLink: (id: Id) => ["cast-link", id] as const,

  performers: {
    all: ["performers"] as const,
    withArchived: ["performers", "with-archived"] as const,
    network: (mode: unknown) => ["performers", "network", mode] as const,
    sharedVideos: (a: string | undefined, b: string | undefined) =>
      ["performers", "shared-videos", a, b] as const,
    latestVideos: (name: string) => ["performers", "latest-videos", name] as const,
    /** One performer's sizzle reel, reshuffled daily by `seed`. */
    sizzle: (id: Id, seed: number) => ["performers", "sizzle", id, seed] as const,
  },
  performer: {
    all: ["performer"] as const,
    detail: (id: Id) => ["performer", id] as const,
  },
  /** A performer's videos by release year, for the career timeline. */
  performerCareer: {
    all: ["performer-career"] as const,
    detail: (id: Id) => ["performer-career", id] as const,
  },
  /** This profile's watching of one performer: first, last, total, favourite. */
  performerHistory: {
    all: ["performer-history"] as const,
    detail: (id: Id) => ["performer-history", id] as const,
  },
  performerVideos: {
    all: ["performer-videos"] as const,
    list: (performer: unknown, params: unknown, sort: unknown) =>
      ["performer-videos", performer, params, sort] as const,
  },
  performerInProgress: {
    all: ["performer-in-progress"] as const,
    forPerformer: (id: Id) => ["performer-in-progress", id] as const,
  },

  studios: {
    all: ["studios"] as const,
    videos: (name: string) => ["studios", "videos", name] as const,
  },
  studio: {
    all: ["studio"] as const,
    detail: (id: Id) => ["studio", id] as const,
  },
  albums: {
    all: ["albums"] as const,
    list: (studio: string) => ["albums", studio] as const,
  },
  album: {
    all: ["album"] as const,
    detail: (id: Id) => ["album", id] as const,
  },
  /** Gallery mode: favourite photos, and a performer's photos. */
  stills: {
    all: ["stills"] as const,
    favourites: ["stills", "favourites"] as const,
    /** The first page only, for the row on Home (a plain query, not the wall's infinite one). */
    homeRow: ["stills", "favourites", "home"] as const,
    performer: (id: Id) => ["stills", "performer", id] as const,
  },
  /** ["series"] is both the index list and the prefix of every series page. */
  series: {
    all: ["series"] as const,
    detail: (id: Id) => ["series", id] as const,
    related: (id: Id) => ["series", id, "related"] as const,
    suggestions: ["series", "suggestions"] as const,
    byPerformer: (performerId: Id) => ["series", "performer", performerId] as const,
    /** Videos found while picking a new series' parts. */
    videoSearch: (query: string) => ["series", "video-search", query] as const,
  },
  tags: ["tags"] as const,
  categories: ["categories"] as const,

  /** The one cache key for `/api/stats` (footer, settings, stats page). */
  libraryStats: ["library-stats"] as const,
  libraryRoots: ["library-roots"] as const,
  libraryBrowse: {
    all: ["library-browse"] as const,
    dir: (dir: string) => ["library-browse", dir] as const,
  },
  libraryCleanup: ["library-cleanup"] as const,
  missingVideos: ["missing-videos"] as const,
  duplicates: ["duplicates"] as const,
  scanLatest: ["scan-latest"] as const,
  syncPlan: ["sync-plan"] as const,
  scanJob: (jobId: Id) => ["scan-job", jobId] as const,
  cacheUsage: ["cache-usage"] as const,
  backups: ["backups"] as const,
  settings: ["settings"] as const,
  stashDbStatus: ["stashdb-status"] as const,
  stashDbPerformers: (term: string) => ["stashdb-performers", term] as const,
  stashDbScenes: (term: string) => ["stashdb-scenes", term] as const,
  stashDbScene: (sceneId: string, itemId: number) => ["stashdb-scene", sceneId, itemId] as const,
  stashDbSceneAll: ["stashdb-scene"] as const,
  bestBits: ["best-bits"] as const,
  releases: ["stashdb-releases"] as const,
  /** StashDB scenes you don't have: the whole library's, and one performer's under it. */
  wanted: {
    all: ["stashdb-wanted"] as const,
    library: ["stashdb-wanted", "library"] as const,
    performers: ["stashdb-wanted", "performer"] as const,
    /** One performer's: every studio's ("all") unless asked for only the studios you collect. */
    performer: (id: Id, studios: "all" | "collected" = "all") => ["stashdb-wanted", "performer", id, studios] as const,
    summary: ["stashdb-wanted", "summary"] as const,
    suggestions: ["stashdb-wanted", "suggestions"] as const,
  },
  releaseCalendar: ["stashdb-calendar"] as const,
  /** The cover app's notes and city (components/cover). */
  cover: ["cover"] as const,
  stashDbStudios: (term: string) => ["stashdb-studios", term] as const,

  authStatus: ["auth-status"] as const,
  /** Covers for the dev-only landing preview (AuthGate, ?landing). */
  landingPreview: (seed: number) => ["landing-preview", seed] as const,
  authenticator: ["authenticator"] as const,
  decoyPassword: ["decoy-password"] as const,
  /** The signed-in account's profiles; survives a profile switch, like auth status. */
  profiles: ["profiles"] as const,
  privacy: ["privacy"] as const,
  /** One restore of the browser's kept data per profile per page load (lib/browserState). */
  browserState: (profileId: number | "single") => ["browser-state", profileId] as const,
  passkeys: ["passkeys"] as const,

  inbox: {
    all: ["inbox"] as const,
    page: (page: number) => ["inbox", page] as const,
    locate: (id: number) => ["inbox", "locate", id] as const,
  },
  inboxCount: ["inbox-count"] as const,
  activity: {
    all: ["activity"] as const,
    byType: (type: unknown) => ["activity", type] as const,
  },
  achievements: ["achievements"] as const,
  quests: (week: string) => ["quests", week] as const,
  /** Ranks and seasons for this profile; see lib/progressApi.ts. */
  progress: ["progress"] as const,
  /** The folder layout on disk (owner only); see api/disk.ts. */
  disk: {
    all: ["disk"] as const,
    tree: ["disk", "tree"] as const,
    files: (root: number | null, path: string) => ["disk", "files", root, path] as const,
  },
  channels: {
    all: ["channels"] as const,
    lineup: (key: string) => ["channels", "lineup", key] as const,
  },
  insights: ["insights"] as const,
} as const;

/**
 * Everything cached under a single item's id, outside the lists: what the
 * detail modal loads when it opens. Used to forget a hidden item's traces.
 */
export function itemScopedKeys(id: Id) {
  return [
    qk.mediaItem.detail(id),
    qk.gallery(id),
    qk.fireMarks(id),
    qk.cuts(id),
    qk.markers(id),
    qk.heatmap(id),
    qk.scrubSprite(id),
    qk.subtitles(id),
    qk.castLink(id),
  ] as const;
}
