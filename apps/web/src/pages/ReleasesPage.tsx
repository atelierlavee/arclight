// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { AppShell } from "@/components/AppShell";
import { PageBody } from "@/components/PageBody";
import { PageRibbon } from "@/components/PageRibbon";
import { StashDbSceneReel } from "@/components/StashDbSceneReel";
import { fetchCalendar, type Calendar, type CalendarScene } from "@/lib/missingScenesApi";
import { dismissRelease } from "@/lib/releasesApi";
import { qk } from "@/lib/queryKeys";
import { cn } from "@/lib/utils";

/**
 * The release calendar: what came out, and what is coming, from the
 * performers and studios this profile follows, by day. Two months back and
 * as far ahead as StashDB lists. Unlike Wanted, scenes you have stay on it,
 * marked, because this is what happened rather than what to look for.
 */
export function ReleasesPage() {
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: qk.releaseCalendar, queryFn: fetchCalendar });
  const hide = useMutation({
    mutationFn: dismissRelease,
    onMutate: (sceneId) =>
      queryClient.setQueryData<Calendar>(qk.releaseCalendar, (current) =>
        current ? { ...current, scenes: current.scenes.filter((scene) => scene.sceneId !== sceneId) } : current,
      ),
    onError: () => void queryClient.invalidateQueries({ queryKey: qk.releaseCalendar }),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: qk.wanted.all });
      void queryClient.invalidateQueries({ queryKey: qk.releases });
    },
  });

  const today = localDate(new Date());
  const scenes = data?.scenes ?? [];
  // Soonest first going forward; newest first going back.
  const upcoming = days(scenes.filter((scene) => scene.date > today)).reverse();
  const past = days(scenes.filter((scene) => scene.date <= today));
  const months = groupBy(past, ([date]) => date.slice(0, 7));
  const onHide = (sceneId: string) => hide.mutate(sceneId);

  return (
    <AppShell title="Releases" ownHeading>
      <div className="relative isolate">
        <PageRibbon />
        <PageBody className="space-y-20 pb-24">
          <header className="space-y-5 pt-6 md:pt-12">
            <p className="text-xs font-semibold uppercase tracking-[0.3em] text-primary">Release calendar</p>
            <h1 className="text-5xl font-black leading-[0.92] tracking-tighter md:text-8xl">
              {isLoading ? (
                "Looking…"
              ) : (
                <>
                  <span className="tabular-nums text-primary">{upcoming.reduce((n, [, list]) => n + list.length, 0)}</span>{" "}
                  coming up
                </>
              )}
            </h1>
            <p className="max-w-xl text-sm text-muted-foreground">
              From StashDB: everyone and every studio you follow, two months back and as far ahead as it lists. Scenes
              you have are greyed.{" "}
              <Link to="/wanted" className="font-medium text-foreground hover:text-primary">
                What you don't have →
              </Link>
            </p>
          </header>

          {data && !data.configured && (
            <p className="max-w-xl text-muted-foreground">
              Set <code className="text-foreground">STASHDB_API_KEY</code> on the server to see releases.
            </p>
          )}
          {data?.configured && !data.following && (
            <p className="max-w-xl text-muted-foreground">
              Follow performers or studios that are linked to StashDB, and their releases show here.
            </p>
          )}
          {data?.configured && data.following && scenes.length === 0 && (
            <p className="max-w-xl text-muted-foreground">
              Nothing in the last two months yet. Releases are checked once a day.
            </p>
          )}

          {upcoming.length > 0 && (
            <section className="space-y-10">
              <SectionTitle>Coming up</SectionTitle>
              {upcoming.map(([date, list]) => (
                <Day key={date} date={date} scenes={list} onHide={onHide} soon />
              ))}
            </section>
          )}

          {months.map(([month, monthDays]) => (
            <section key={month} className="space-y-10">
              <SectionTitle>{monthName(month)}</SectionTitle>
              {monthDays.map(([date, list]) => (
                <Day key={date} date={date} scenes={list} onHide={onHide} today={date === today} />
              ))}
            </section>
          ))}
        </PageBody>
      </div>
    </AppShell>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="text-4xl font-black tracking-tighter text-foreground/90 md:text-6xl">{children}</h2>
  );
}

/** One day: its date set large on the left, its releases in a reel beside it. */
function Day({
  date,
  scenes,
  onHide,
  today = false,
  soon = false,
}: {
  date: string;
  scenes: CalendarScene[];
  onHide: (sceneId: string) => void;
  today?: boolean;
  soon?: boolean;
}) {
  const day = new Date(`${date}T12:00:00`);
  return (
    <div className="flex flex-col gap-4 md:flex-row md:gap-10">
      <div className="flex shrink-0 items-baseline gap-3 md:w-28 md:flex-col md:items-start md:gap-0">
        <span className={cn("text-5xl font-black tabular-nums leading-none tracking-tighter md:text-6xl", (today || soon) && "text-primary")}>
          {day.getDate()}
        </span>
        <span className="text-xs font-semibold uppercase tracking-[0.25em] text-muted-foreground">
          {today ? "Today" : day.toLocaleDateString(undefined, { weekday: "short", month: soon ? "short" : undefined })}
        </span>
      </div>
      <div className="min-w-0 flex-1">
        <StashDbSceneReel scenes={scenes} onHide={onHide} hideLabel="Hide (have it, or not interested)" />
      </div>
    </div>
  );
}

/** The scenes grouped by date, newest date first. */
function days(scenes: CalendarScene[]): [string, CalendarScene[]][] {
  return groupBy(scenes, (scene) => scene.date).sort((a, b) => b[0].localeCompare(a[0]));
}

function groupBy<T>(list: T[], key: (item: T) => string): [string, T[]][] {
  const groups = new Map<string, T[]>();
  for (const item of list) {
    const k = key(item);
    groups.set(k, [...(groups.get(k) ?? []), item]);
  }
  return [...groups.entries()];
}

function monthName(month: string): string {
  const date = new Date(`${month}-01T12:00:00`);
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString(undefined, { month: "long", year: sameYear ? undefined : "numeric" });
}

/** YYYY-MM-DD in the viewer's own time zone, to compare with release dates. */
function localDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
