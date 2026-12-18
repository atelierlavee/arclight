// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import {
  PERFORMER_GENDERS,
  type PerformerDetail,
} from "@/lib/performerApi";

function formatBirthdate(birthdate: string): string {
  // Built from the parts rather than parsed, so no time zone can move it a day.
  const [y, m, d] = birthdate.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

type Fact = { label: string; value: string };

/** The facts that are known, in reading order. */
function knownFacts(performer: PerformerDetail): Fact[] {
  const facts: (Fact | null)[] = [
    performer.birthdate ? { label: "Born", value: formatBirthdate(performer.birthdate) } : null,
    performer.gender ? { label: "Gender", value: PERFORMER_GENDERS[performer.gender] } : null,
    performer.country ? { label: "Country", value: performer.country } : null,
    performer.ethnicity ? { label: "Ethnicity", value: performer.ethnicity } : null,
    performer.heightCm ? { label: "Height", value: `${performer.heightCm} cm` } : null,
    performer.hairColor ? { label: "Hair", value: performer.hairColor } : null,
    performer.eyeColor ? { label: "Eyes", value: performer.eyeColor } : null,
  ];
  return facts.filter((fact): fact is Fact => fact !== null);
}

/**
 * "Inside left ankle (Cat), Navel" as separate items. Commas inside brackets
 * belong to one item, so a description is not cut in half.
 */
function splitList(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const char of text) {
    if (char === "(") depth++;
    else if (char === ")") depth = Math.max(0, depth - 1);
    if (char === "," && depth === 0) {
      parts.push(current.trim());
      current = "";
    } else {
      current += char;
    }
  }
  parts.push(current.trim());
  return parts.filter(Boolean);
}

/**
 * A performer's profile facts as a short, centred spec sheet: each fact a
 * tiny spaced label over its value, laid out in a wrapping row with no
 * boxes around them. Tattoos and piercings follow as one line each. Only
 * what is known is shown; with nothing known, nothing at all.
 */
export function PerformerFacts({ performer }: { performer: PerformerDetail }) {
  const facts = knownFacts(performer);
  const empty = facts.length === 0 && !performer.tattoos && !performer.piercings;

  if (empty) return null;

  const tattoos = performer.tattoos ? splitList(performer.tattoos) : [];
  const piercings = performer.piercings ? splitList(performer.piercings) : [];

  return (
    <section aria-label="Details" className="flex flex-col items-center gap-3 text-center">
      {facts.length > 0 && (
        <dl className="flex flex-wrap justify-center gap-x-7 gap-y-3">
          {facts.map((fact) => (
            <div key={fact.label} className="flex flex-col-reverse items-center gap-1">
              <dt className="text-[10px] font-semibold uppercase tracking-[0.3em] text-primary">
                {fact.label}
              </dt>
              <dd className="text-sm font-semibold text-foreground">{fact.value}</dd>
            </div>
          ))}
        </dl>
      )}

      {(tattoos.length > 0 || piercings.length > 0) && (
        <div className="max-w-2xl space-y-1 text-sm text-foreground/80">
          {tattoos.length > 0 && (
            <p>
              <span className="mr-2 text-[10px] font-semibold uppercase tracking-[0.3em] text-primary">
                Tattoos
              </span>
              {tattoos.join(" · ")}
            </p>
          )}
          {piercings.length > 0 && (
            <p>
              <span className="mr-2 text-[10px] font-semibold uppercase tracking-[0.3em] text-primary">
                Piercings
              </span>
              {piercings.join(" · ")}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
