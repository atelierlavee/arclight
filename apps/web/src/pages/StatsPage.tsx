// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useRouterState } from "@tanstack/react-router";
import { AppShell } from "@/components/AppShell";
import { YouTabs } from "@/components/YouTabs";
import { openDetails, openWatchPage } from "@/lib/appEvents";
import { fetchAuthStatus } from "@/lib/authApi";
import {
  achievements,
  funFacts,
  hallOfFame,
  localDay,
  secondsByDay,
  streaks,
  type Insights,
} from "@/lib/insights";
import { fetchInsights } from "@/lib/insightsApi";
import { fetchAchievements } from "@/lib/achievementsApi";
import { MilestonesTimeline } from "./stats/MilestonesTimeline";
import { Records } from "./stats/Records";
import {
  ClockScene,
  GRADIENT,
  HoursScene,
  PerformerScene,
  RepeatScene,
  Scene,
  SceneTitle,
  StreakScene,
  VideoScene,
} from "./stats/Scenes";
import { Tally } from "./stats/Tally";
import { libraryReach, totalSeconds } from "./stats/statsData";
import { Trophies } from "./stats/Trophies";
import { Quests } from "./stats/Quests";
import { useHeadline } from "./stats/useHeadline";
import { YourYear } from "./stats/YourYear";
import { Following } from "./stats/Following";
import { fetchFollowingStats } from "@/lib/followingApi";
import { qk } from "@/lib/queryKeys";
import { useProfile } from "@/lib/profile";
import { displayName } from "@/lib/profilesApi";

/**
 * Your viewing as a story told a screen at a time: the hours, your #1
 * performer and video full-bleed, what you play on repeat, when you watch,
 * your streak — then the year, records, journey, tally, following and
 * trophies, in the same big type.
 *
 * Everything here reads; nothing on this page writes. The watch log only
 * began when the page was added, so chapters appear as there is something
 * real to put in them.
 */
export function StatsPage() {
  return (
    // No shell title: the opening is the title.
    <AppShell actions={<YouTabs />}>
      <StatsView />
    </AppShell>
  );
}

/** Your viewing, looked back on. */
function StatsView() {
  const { data, isLoading } = useQuery({
    queryKey: qk.insights,
    queryFn: fetchInsights,
  });
  const { data: auth } = useQuery({
    queryKey: qk.authStatus,
    queryFn: fetchAuthStatus,
  });
  const { profile } = useProfile();
  // Your full name in the greeting; the username when you haven't given one.
  const name = profile ? displayName(profile) : (auth?.user?.username ?? null);
  const openItem = (id: number) => openDetails(id);
  const playItem = (id: number, resume = false) =>
    openWatchPage(id, { resume });

  return (
    <>
      {isLoading && (
        <p className="px-6 py-8 text-sm text-muted-foreground">Loading…</p>
      )}
      {data && (
        <StatsStory
          data={data}
          name={name}
          onOpenItem={openItem}
          onPlayItem={playItem}
        />
      )}
    </>
  );
}

function StatsStory({
  data,
  name,
  onOpenItem,
  onPlayItem,
}: {
  data: Insights;
  name: string | null;
  onOpenItem: (id: number) => void;
  onPlayItem: (id: number, resume?: boolean) => void;
}) {
  const today = localDay(new Date());
  const days = useMemo(() => secondsByDay(data.log), [data]);
  const streak = useMemo(() => streaks(days, today), [days, today]);
  const facts = useMemo(() => funFacts(data.log), [data]);
  const total = useMemo(() => totalSeconds(data.log), [data]);
  const hall = useMemo(() => hallOfFame(data), [data]);
  const headline = useHeadline(data, hall.mainEvent);
  const hasHistory = total >= 60;
  const hasTally = (data.oLog?.length ?? 0) > 0;
  // Shared with the app-wide unlock watcher, which keeps it current.
  const { data: record } = useQuery({
    queryKey: qk.achievements,
    queryFn: fetchAchievements,
    staleTime: Infinity,
  });
  const { data: followingStats } = useQuery({
    queryKey: qk.following.stats,
    queryFn: fetchFollowingStats,
  });
  // Only for someone who follows anyone and has watched something: otherwise
  // every figure in it would be a dash.
  const hasFollowing =
    !!followingStats &&
    followingStats.following.performers + followingStats.following.studios >
      0 &&
    followingStats.share.total > 0;

  // An unlock toast's "View" lands here with #trophies; the chapter only
  // exists once the data has, so the browser's own jump would miss it.
  const hash = useRouterState({ select: (state) => state.location.hash });
  useEffect(() => {
    if (hash === "trophies")
      document
        .getElementById("trophies")
        ?.scrollIntoView({ behavior: "smooth" });
  }, [hash]);

  const { performerCount, studioCount, activeDays } = libraryReach(data, days);

  return (
    <>
      <div className="pb-16">
        <HoursScene
          name={name}
          total={total}
          videos={facts.videosWatched}
          performers={performerCount}
          studios={studioCount}
          hasHistory={hasHistory}
        />
        <PerformerScene data={data} hall={hall} />
        <VideoScene
          data={data}
          headline={headline}
          onOpenItem={onOpenItem}
          onPlayItem={onPlayItem}
        />
        <RepeatScene hall={hall} onOpenItem={onOpenItem} />
        {hasHistory && (
          <ClockScene data={data} lateShare={facts.lateNightShare} />
        )}
        {hasHistory && (
          <StreakScene
            current={streak.current}
            longest={streak.longest}
            activeDays={activeDays}
            averageDay={facts.averageDaySeconds}
          />
        )}

        {/* Always shown — an empty calendar is a goal to fill, not a gap. */}
        <Scene full={false}>
          <SceneTitle kicker="Month by month, sin by sin">
            Your <span className={GRADIENT}>year.</span>
          </SceneTitle>
          <YourYear
            data={data}
            days={days}
            today={today}
            onOpenItem={onOpenItem}
          />
        </Scene>

        {hasHistory && (
          <Scene full={false}>
            <SceneTitle kicker="Your most shameless records">
              Personal <span className={GRADIENT}>records.</span>
            </SceneTitle>
            <Records data={data} onOpenItem={onOpenItem} />
          </Scene>
        )}

        {hasHistory && (
          <Scene full={false}>
            <SceneTitle kicker="How deep you’ve gone">
              Your <span className={GRADIENT}>journey.</span>
            </SceneTitle>
            <MilestonesTimeline data={data} />
          </Scene>
        )}

        {/* Only once the counter has been used: an empty tally is not a goal
          the way an empty calendar is. */}
        {hasTally && (
          <Scene full={false}>
            <SceneTitle kicker="Your tally">
              The <span className={GRADIENT}>count.</span>
            </SceneTitle>
            <Tally data={data} onOpenItem={onOpenItem} />
          </Scene>
        )}

        {hasFollowing && (
          <Scene full={false}>
            <SceneTitle kicker="Who you can’t stop watching">
              <span className={GRADIENT}>Following.</span>
            </SceneTitle>
            <Following stats={followingStats} />
          </Scene>
        )}

        {/* Draws its own scene: none at all when there are no quests. */}
        <Quests onOpenItem={onOpenItem} />

        <Scene id="trophies" full={false}>
          <SceneTitle kicker="Trophies of excess">
            Your <span className={GRADIENT}>trophies.</span>
          </SceneTitle>
          <Trophies
            list={achievements(data, today)}
            unlocked={record?.unlocked ?? {}}
          />
        </Scene>
      </div>
    </>
  );
}
