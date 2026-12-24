// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Cake, Crown, Flame, Images, Sparkles } from "lucide-react";
import { PerformerAvatar } from "@/components/PerformerAvatar";
import { performerImageUrl } from "@/lib/performerApi";
import { thumbnailUrl } from "@/lib/mediaItemApi";
import { qk } from "@/lib/queryKeys";
import { weekQuery } from "@/lib/museApi";

type PerformerRef = { id: number; name: string; hasImage: boolean };

export type Moment =
  | { kind: "muse"; key: string; at: string; performer: PerformerRef; line: string }
  | { kind: "birthday"; key: string; at: string; performer: PerformerRef; age: number | null }
  | { kind: "debut"; key: string; at: string; performer: PerformerRef; years: number; firstScene: string | null }
  | { kind: "milestone"; key: string; at: string; performer: PerformerRef; scenes: number }
  | {
      kind: "album";
      key: string;
      at: string;
      albumId: number;
      title: string;
      coverItemId: number | null;
      photoCount: number;
      video: { id: number; title: string } | null;
    };

/** The viewer's own date, YYYY-MM-DD, so birthdays land on their day. */
export function localToday(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

async function fetchMoments(today: string): Promise<{ moments: Moment[] }> {
  const res = await fetch(`/api/feed/moments?today=${today}&${weekQuery()}`);
  if (!res.ok) throw new Error(`Request failed: ${res.status}`);
  return res.json();
}

/**
 * Posts that aren't a video: the week's muse, birthdays, first-scene
 * anniversaries and milestones of who you follow, and new photo sets. Shown
 * above the Feed's videos; nothing at all on a day without any.
 */
export function FeedMoments() {
  const today = localToday();
  const { data } = useQuery({
    queryKey: qk.feedMoments(today),
    queryFn: () => fetchMoments(today),
    staleTime: 10 * 60_000,
  });
  const moments = data?.moments ?? [];
  if (moments.length === 0) return null;
  return (
    <section aria-label="Milestones" className="mb-6 space-y-3 px-4 sm:px-0">
      {moments.map((moment) => (
        <MomentCard key={moment.key} moment={moment} />
      ))}
    </section>
  );
}

function Avatar({ performer }: { performer: PerformerRef }) {
  return (
    <PerformerAvatar
      name={performer.name}
      src={performerImageUrl({ ...performer, hasBanner: false }, "avatar")}
      className="size-14 shrink-0 rounded-full"
    />
  );
}

function Shell({
  icon,
  kicker,
  to,
  children,
  media,
}: {
  icon: React.ReactNode;
  kicker: string;
  to: { kind: "performer"; id: number } | { kind: "album"; id: number };
  children: React.ReactNode;
  media: React.ReactNode;
}) {
  const body = (
    <>
      {media}
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.25em] text-primary">
          {icon}
          {kicker}
        </p>
        {children}
      </div>
    </>
  );
  const className =
    "flex items-center gap-4 rounded-2xl border border-border bg-card/60 p-4 transition-colors hover:bg-accent/40";
  return to.kind === "performer" ? (
    <Link to="/performer/$performerId" params={{ performerId: String(to.id) }} className={className}>
      {body}
    </Link>
  ) : (
    <Link to="/album/$albumId" params={{ albumId: String(to.id) }} className={className}>
      {body}
    </Link>
  );
}

function Title({ children }: { children: React.ReactNode }) {
  return <p className="mt-1 text-base font-bold leading-snug">{children}</p>;
}
function Line({ children }: { children: React.ReactNode }) {
  return <p className="mt-0.5 text-sm text-muted-foreground">{children}</p>;
}
function Name({ children }: { children: React.ReactNode }) {
  return <span className="sensitive">{children}</span>;
}

export function MomentCard({ moment }: { moment: Moment }) {
  switch (moment.kind) {
    case "muse":
      return (
        <Shell
          icon={<Crown className="size-3.5" />}
          kicker="Muse of the week"
          to={{ kind: "performer", id: moment.performer.id }}
          media={<Avatar performer={moment.performer} />}
        >
          <Title>
            <Name>{moment.performer.name}</Name> owns your week.
          </Title>
          <Line>{moment.line}</Line>
        </Shell>
      );
    case "birthday":
      return (
        <Shell
          icon={<Cake className="size-3.5" />}
          kicker="Born today"
          to={{ kind: "performer", id: moment.performer.id }}
          media={<Avatar performer={moment.performer} />}
        >
          <Title>
            <Name>{moment.performer.name}</Name>
            {moment.age !== null ? ` turns ${moment.age} today.` : " has a birthday today."}
          </Title>
          <Line>Celebrate the way they'd want you to.</Line>
        </Shell>
      );
    case "debut":
      return (
        <Shell
          icon={<Sparkles className="size-3.5" />}
          kicker={`${moment.years} ${moment.years === 1 ? "year" : "years"} ago today`}
          to={{ kind: "performer", id: moment.performer.id }}
          media={<Avatar performer={moment.performer} />}
        >
          <Title>
            <Name>{moment.performer.name}</Name> shot their first scene.
          </Title>
          <Line>
            {moment.firstScene ? (
              <>
                It started with <span className="sensitive">“{moment.firstScene}”</span>. Look at them now.
              </>
            ) : (
              "Look how far they've gone since."
            )}
          </Line>
        </Shell>
      );
    case "milestone":
      return (
        <Shell
          icon={<Flame className="size-3.5" />}
          kicker="Milestone"
          to={{ kind: "performer", id: moment.performer.id }}
          media={<Avatar performer={moment.performer} />}
        >
          <Title>
            <Name>{moment.performer.name}</Name> just passed {moment.scenes} scenes.
          </Title>
          <Line>And not slowing down.</Line>
        </Shell>
      );
    case "album":
      return (
        <Shell
          icon={<Images className="size-3.5" />}
          kicker="New photo set"
          to={{ kind: "album", id: moment.albumId }}
          media={
            <span className="block size-14 shrink-0 overflow-hidden rounded-xl bg-muted">
              {moment.coverItemId !== null && (
                <img src={thumbnailUrl({ id: moment.coverItemId }, "small")} alt="" className="size-full object-cover" />
              )}
            </span>
          }
        >
          <Title>
            <Name>{moment.title}</Name>
          </Title>
          <Line>
            {moment.photoCount} {moment.photoCount === 1 ? "still" : "stills"} too hot to keep moving
            {moment.video ? (
              <>
                , from <span className="sensitive">{moment.video.title}</span>
              </>
            ) : null}
            .
          </Line>
        </Shell>
      );
  }
}
