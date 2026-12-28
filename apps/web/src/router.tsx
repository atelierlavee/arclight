// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import {
  createRootRoute,
  createRoute,
  redirect,
  createRouter,
} from "@tanstack/react-router";
import { AppLayout } from "@/components/AppShell";
import { RouteErrorFallback } from "@/components/RouteErrorFallback";
import { trackHistory } from "@/lib/navHistory";
import { AlbumPage } from "@/pages/AlbumPage";
import { AlbumsPage } from "@/pages/AlbumsPage";
import { StillsPage } from "@/pages/StillsPage";
import { BrowsePage } from "@/pages/BrowsePage";
import { GuidePage } from "@/pages/GuidePage";
import { ActivityPage } from "./pages/ActivityPage";
import { FeedPage } from "./pages/FeedPage";
import { HomePage } from "@/pages/HomePage";
import { InboxPage } from "@/pages/InboxPage";
import { MissingPage } from "@/pages/MissingPage";
import { WantedPage } from "@/pages/WantedPage";
import { PerformerPage } from "@/pages/PerformerPage";
import { PerformersPage } from "@/pages/PerformersPage";
import { StudioPage } from "@/pages/StudioPage";
import { StudiosPage } from "@/pages/StudiosPage";
import { TagsPage } from "@/pages/TagsPage";
import { SinsPage } from "@/pages/SinsPage";
import { SettingsPage } from "@/pages/SettingsPage";
import { SeriesPage } from "@/pages/SeriesPage";
import { SeriesPageIndex } from "@/pages/SeriesPageIndex";
import { WatchPage } from "@/pages/WatchPage";
import { ChannelsPage } from "@/pages/ChannelsPage";
import { FoldersPage } from "@/pages/FoldersPage";
import { MapPage } from "@/pages/MapPage";
import type { NetworkView } from "@/lib/performerApi";

// The shell lives here, once, rather than in each page: a page-owned shell
// was torn down by every navigation, and the mini player with it.
const rootRoute = createRootRoute({ component: AppLayout });

const homeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: HomePage,
});

const browseRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/browse",
  /**
   * Everything that makes this view what it is lives in the URL.
   *
   * The composable filters (§7) join the sort here rather
   * than living in component state, so a filtered view survives a reload,
   * pastes as a link, and gets its own remembered scroll position — the
   * router keys those on the full href.
   *
   * `tag`, `performer` and `studio` are the single-value entry points other
   * pages already link to (a tag chip, a performer page). They stay as they
   * are; `tags` and `performers` are the multi-value filters the filter bar
   * writes. Keeping both means no existing link has to be rewritten.
   */
  validateSearch: (
    search: Record<string, unknown>,
  ): {
    tag?: string;
    performer?: string;
    studio?: string;
    kind?: string;
    collectionId?: number;
    sort?: string;
    year?: number;
    q?: string;
    tags?: string;
    performers?: string;
    watched?: string;
    organised?: string;
    favorite?: string;
    watchLater?: string;
    following?: string;
    minDuration?: number;
    maxDuration?: number;
    resolution?: string;
    format?: string;
    addedWithin?: number;
    minRating?: number;
    month?: number;
    /** The grid's page, 1-based; left out on page 1. */
    page?: number;
  } => ({
    tag: typeof search.tag === "string" ? search.tag : undefined,
    performer:
      typeof search.performer === "string" ? search.performer : undefined,
    studio: typeof search.studio === "string" ? search.studio : undefined,
    kind: typeof search.kind === "string" ? search.kind : undefined,
    collectionId:
      search.collectionId != null ? Number(search.collectionId) : undefined,
    sort: typeof search.sort === "string" ? search.sort : undefined,
    year: search.year != null ? Number(search.year) : undefined,
    q: typeof search.q === "string" ? search.q : undefined,
    tags: typeof search.tags === "string" ? search.tags : undefined,
    performers:
      typeof search.performers === "string" ? search.performers : undefined,
    watched: typeof search.watched === "string" ? search.watched : undefined,
    organised:
      typeof search.organised === "string" ? search.organised : undefined,
    favorite: typeof search.favorite === "string" ? search.favorite : undefined,
    watchLater: typeof search.watchLater === "string" ? search.watchLater : undefined,
    following: typeof search.following === "string" ? search.following : undefined,
    minDuration:
      search.minDuration != null ? Number(search.minDuration) : undefined,
    maxDuration:
      search.maxDuration != null ? Number(search.maxDuration) : undefined,
    resolution:
      typeof search.resolution === "string" ? search.resolution : undefined,
    format: typeof search.format === "string" ? search.format : undefined,
    addedWithin:
      search.addedWithin != null ? Number(search.addedWithin) : undefined,
    minRating:
      search.minRating != null ? Number(search.minRating) : undefined,
    month: search.month != null ? Number(search.month) : undefined,
    page:
      search.page != null && Number(search.page) > 1
        ? Math.trunc(Number(search.page))
        : undefined,
  }),
  component: BrowsePage,
});

const performerRoute = createRoute({
  getParentRoute: () => rootRoute,
  // Keyed by id rather than name so renaming a performer doesn't break links.
  path: "/performer/$performerId",
  component: PerformerPage,
});

const performersRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/performers",
  // In the URL rather than state, so the network view survives a reload and
  // the back button returns to it from a profile opened there.
  validateSearch: (search: Record<string, unknown>): { view?: "network" | "list" } & NetworkView => {
    const int = (value: unknown) =>
      value != null && Number.isInteger(Number(value)) ? Number(value) : undefined;
    const text = (value: unknown) => (typeof value === "string" && value ? value : undefined);
    return {
      view: search.view === "network" ? "network" : search.view === "list" ? "list" : undefined,
      // What the network links performers by; absent means shared videos.
      // Studios is the default, so only "videos" needs saying.
      by: search.by === "videos" ? "videos" : undefined,
      focus: int(search.focus),
      depth: int(search.depth) === 2 ? 2 : undefined,
      hidden: text(search.hidden),
      studios: int(search.studios) === 1 ? 1 : undefined,
      path: text(search.path),
    };
  },
  component: PerformersPage,
});

// Your rank, season, quests, stats and trophies, all on one page.
const sinsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/sins",
  component: SinsPage,
});

// Stats and Season are one page now, Sins; old links (and the hash a toast
// sends, #quests or #trophies) land there.
const statsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/stats",
  beforeLoad: ({ location }) => {
    throw redirect({ to: "/sins", hash: location.hash || undefined });
  },
});

const albumsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/albums",
  component: AlbumsPage,
});

const stillsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/stills",
  component: StillsPage,
});

const seriesIndexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/series",
  component: SeriesPageIndex,
});

const seriesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/series/$seriesId",
  component: SeriesPage,
});

const watchRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/watch/$itemId",
  validateSearch: (search: Record<string, unknown>): {
    autoplay?: boolean;
    resume?: boolean;
    t?: number;
  } => ({
    autoplay: search.autoplay === true || search.autoplay === "true" || undefined,
    resume: search.resume === true || search.resume === "true" || undefined,
    // Where to start, in seconds: Moments' "Watch full" opens a video at the
    // moment it was showing. Only with autoplay; a bad value is dropped.
    t:
      search.t != null && Number.isFinite(Number(search.t)) && Number(search.t) > 0
        ? Math.floor(Number(search.t))
        : undefined,
  }),
  component: WatchPage,
});

// The peep wall is Channels' "Wall" view now; old links land there.
const peepRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/peep",
  beforeLoad: () => {
    throw redirect({ to: "/channels", search: { view: "wall" } });
  },
});

// The library map. `focus` centres it on one video.
const mapRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/map",
  validateSearch: (search: Record<string, unknown>): { focus?: number } => {
    const focus = Number(search.focus);
    return { focus: Number.isInteger(focus) && focus > 0 ? focus : undefined };
  },
  component: function MapRouteComponent() {
    const { focus } = mapRoute.useSearch();
    return <MapPage focus={focus} />;
  },
});

// The library as live TV. `c` is the channel tuned to; none means the first.
// `view` is "wall" for the peep wall of silent previews; none means the set.
const channelsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/channels",
  validateSearch: (search: Record<string, unknown>): { c?: string; view?: "wall" | "moments" } => ({
    c: typeof search.c === "string" && search.c.length <= 100 ? search.c : undefined,
    view: search.view === "wall" ? "wall" : search.view === "moments" ? "moments" : undefined,
  }),
  component: ChannelsPage,
});

// The library as laid out on disk. `root` is a scan folder's id, `path` a
// folder under it; neither means the first scan folder's top.
const foldersRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/folders",
  validateSearch: (search: Record<string, unknown>): { root?: number; path?: string } => {
    const root = Number(search.root);
    return {
      root: Number.isInteger(root) && root > 0 ? root : undefined,
      path: typeof search.path === "string" && search.path.length <= 4000 ? search.path : undefined,
    };
  },
  component: FoldersPage,
});

const albumRoute = createRoute({
  getParentRoute: () => rootRoute,
  // Keyed by id, like performers: an album's title comes from its folder
  // name, so renaming the folder would otherwise break every link to it.
  path: "/album/$albumId",
  component: AlbumPage,
});

const tagsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/tags",
  component: TagsPage,
});

const studiosRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/studios",
  component: StudiosPage,
});

const studioRoute = createRoute({
  getParentRoute: () => rootRoute,
  // Keyed by id, like performers and albums: a studio's name is derived from
  // filenames, so a rename would otherwise break every link to it.
  path: "/studio/$studioId",
  component: StudioPage,
});

// The video being reviewed is in the URL, so a link can open the inbox right
// at it and a reload stays on it.
const inboxRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/inbox",
  validateSearch: (search: Record<string, unknown>): { item?: number } => {
    const n = Number(search.item);
    return { item: Number.isInteger(n) && n > 0 ? n : undefined };
  },
  component: InboxPage,
});

const missingRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/missing",
  component: MissingPage,
});

// StashDB scenes of your performers that you don't have. performerId
// narrows it to one muse (named as on the feed, since Browse's performer is a
// name and search params share one type across routes); allStudios then
// lists every studio's scenes of hers, not only the studios you collect
// (not "studios", which the muse network uses for something else).
const wantedRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/wanted",
  validateSearch: (search: Record<string, unknown>): { performerId?: number; allStudios?: true } => {
    const n = Number(search.performerId);
    return {
      performerId: Number.isInteger(n) && n > 0 ? n : undefined,
      allStudios: search.allStudios === true || search.allStudios === "true" ? true : undefined,
    };
  },
  component: WantedPage,
});

// The release calendar is Feed's "Released" tab now; old links land there.
const releasesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/releases",
  beforeLoad: () => {
    throw redirect({ to: "/feed", search: { view: "calendar" } });
  },
});

const helpRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/help",
  // The shortcuts are the Guide's last section now; old links land there.
  beforeLoad: () => {
    throw redirect({ to: "/guide", hash: "shortcuts" });
  },
});

const guideRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/guide",
  component: GuidePage,
});

const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings",
  // In the URL rather than component state: settings pages are where you
  // reload after changing something, and coming back to the first tab every
  // time would undo the point of splitting them up.
  validateSearch: (search: Record<string, unknown>): { tab?: string } => ({
    tab: typeof search.tab === "string" ? search.tab : undefined,
  }),
  component: SettingsPage,
});

const followingRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/following",
  // Following is managed from the feed now; old links and bookmarks land
  // there with the panel open.
  beforeLoad: () => {
    throw redirect({ to: "/feed", search: { manage: true } });
  },
});

// Everything from who you follow, newest first.
const feedRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/feed",
  // performerId / studioId narrow it to one of who you follow; order=added
  // sorts by arrival instead of release.
  validateSearch: (
    search: Record<string, unknown>,
  ): { order?: "added"; performerId?: number; studioId?: number; manage?: true; view?: "calendar" } => {
    const id = (value: unknown) => {
      const n = Number(value);
      return Number.isInteger(n) && n > 0 ? n : undefined;
    };
    return {
      order: search.order === "added" ? "added" : undefined,
      performerId: id(search.performerId),
      studioId: id(search.studioId),
      // The Following panel, open over the feed.
      manage: search.manage === true || search.manage === "true" ? true : undefined,
      // The release calendar, as Feed's second tab.
      view: search.view === "calendar" ? "calendar" : undefined,
    };
  },
  component: FeedPage,
});

// Your activity: the library's activity log. Still at /diary, where the
// watch diary it replaced lived, so old links land on it.
const diaryRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/diary",
  component: ActivityPage,
});

const seasonRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/season",
  beforeLoad: () => {
    throw redirect({ to: "/sins", hash: "season" });
  },
});

const accountRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/account",
  // Your details live in Settings → Personal now; old links land there.
  beforeLoad: () => {
    throw redirect({ to: "/settings", search: { tab: "account" } });
  },
});

const routeTree = rootRoute.addChildren([
  homeRoute,
  browseRoute,
  performerRoute,
  performersRoute,
  sinsRoute,
  statsRoute,
  albumsRoute,
  stillsRoute,
  seriesIndexRoute,
  seriesRoute,
  watchRoute,
  channelsRoute,
  mapRoute,
  peepRoute,
  foldersRoute,
  albumRoute,
  studiosRoute,
  tagsRoute,
  studioRoute,
  inboxRoute,
  missingRoute,
  wantedRoute,
  releasesRoute,
  helpRoute,
  guideRoute,
  settingsRoute,
  accountRoute,
  followingRoute,
  feedRoute,
  diaryRoute,
  seasonRoute,
]);

export const router = createRouter({
  routeTree,
  defaultErrorComponent: RouteErrorFallback,
  /**
   * Coming back to a grid returns you to where you were, rather than the top.
   *
   * The window is the scroller — no page owns a scroll container — so the
   * router's own restoration is enough and there is nothing to plumb through
   * the layout.
   *
   * Keyed on the full href, including the search string, on purpose: the
   * browse page keeps its filters and sort there, so each filtered view
   * remembers its own position instead of every view sharing one. Changing a
   * filter is a different list and correctly starts at the top.
   */
  scrollRestoration: true,
});

// The top bar's back and forward arrows follow this (lib/navHistory.ts).
trackHistory(router.history);

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
