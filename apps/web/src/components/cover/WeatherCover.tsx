// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Cloud, CloudRain, CloudSun, Loader2, Sun } from "lucide-react";
import { saveCover, useCoverData } from "./coverStorage";

/**
 * A weather app for a city you type, with a forecast worked out from the
 * city and the date rather than fetched: the cover may make no request, and
 * a believable week is all it needs. The same city on the same day always
 * gets the same forecast, so it doesn't change on every look.
 */
const KINDS = [
  { label: "Sunny", icon: Sun },
  { label: "Partly cloudy", icon: CloudSun },
  { label: "Cloudy", icon: Cloud },
  { label: "Light rain", icon: CloudRain },
] as const;

function seeded(text: string): () => number {
  let h = 2166136261;
  for (const char of text) h = Math.imul(h ^ char.charCodeAt(0), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

function forecast(city: string) {
  const today = new Date();
  const random = seeded(`${city.toLowerCase()}|${today.toDateString()}`);
  const base = 18 + Math.round(random() * 14);
  return Array.from({ length: 7 }, (_, i) => {
    const date = new Date(today.getTime() + i * 86_400_000);
    const high = base + Math.round(random() * 6 - 3);
    return { date, high, low: high - 6 - Math.round(random() * 4), kind: KINDS[Math.floor(random() * KINDS.length)] };
  });
}

export function WeatherCover() {
  const { data, isPending } = useCoverData();
  if (isPending) return <Loader2 className="m-auto size-5 animate-spin text-zinc-400" />;
  return <Forecast initialCity={data?.city ?? "Bengaluru"} />;
}

function Forecast({ initialCity }: { initialCity: string }) {
  const queryClient = useQueryClient();
  const [city, setCity] = useState(initialCity);
  const [draft, setDraft] = useState(city);
  const week = forecast(city);
  const now = week[0];

  return (
    <div className="flex-1 bg-gradient-to-b from-sky-400 to-sky-200 p-4 text-white md:p-8">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const next = draft.trim();
          if (!next) return;
          setCity(next);
          void saveCover({ city: next }, queryClient);
        }}
        className="mx-auto mb-6 max-w-md"
      >
        <input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          aria-label="City"
          placeholder="Search for a city"
          className="w-full rounded-full bg-white/25 px-4 py-2 text-white placeholder:text-white/70 outline-none focus:bg-white/35"
        />
      </form>
      <div className="mx-auto max-w-md text-center">
        <p className="text-2xl font-medium">{city}</p>
        <p className="text-7xl font-extralight">{now.high}°</p>
        <p className="text-lg">{now.kind.label}</p>
        <p className="text-sm text-white/80">
          H:{now.high}° L:{now.low}°
        </p>
      </div>
      <ul className="mx-auto mt-8 max-w-md divide-y divide-white/20 rounded-2xl bg-white/20 px-4 backdrop-blur">
        {week.map((day, index) => (
          <li key={day.date.toDateString()} className="flex items-center gap-4 py-3">
            <span className="w-16 font-medium">{index === 0 ? "Today" : day.date.toLocaleDateString(undefined, { weekday: "short" })}</span>
            <day.kind.icon className="size-5" />
            <span className="flex-1 text-right text-white/80">{day.low}°</span>
            <span className="w-10 text-right font-medium">{day.high}°</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
