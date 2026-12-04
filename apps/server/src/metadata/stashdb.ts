// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

/**
 * StashDB lookups, for filling in a performer's facts.
 *
 * The one place this app talks to the internet for metadata, which is why it
 * is opt-in: nothing here runs until `STASHDB_API_KEY` is set, and
 * nothing is stored from a lookup until they pick a match and apply it.
 */

const ENDPOINT = "https://stashdb.org/graphql";
const TIMEOUT_MS = 15_000;

export class StashDbError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 502,
  ) {
    super(message);
  }
}

/**
 * The key comes from the environment, not the database or the UI: it is a
 * credential, and a database row would put it in every backup. Read on each
 * call rather than cached, so it is the one place to look.
 */
export function getStashDbKey(): string | null {
  const apiKey = process.env.STASHDB_API_KEY?.trim();
  return apiKey ? apiKey : null;
}

/** A performer as StashDB returns it, only the fields asked for below. */
type RawPerformer = {
  id: string;
  name: string;
  disambiguation: string | null;
  gender: string | null;
  birth_date: string | null;
  country: string | null;
  ethnicity: string | null;
  eye_color: string | null;
  hair_color: string | null;
  height: number | null;
  band_size: number | null;
  cup_size: string | null;
  waist_size: number | null;
  hip_size: number | null;
  career_start_year: number | null;
  career_end_year: number | null;
  tattoos: { location: string; description: string | null }[] | null;
  piercings: { location: string; description: string | null }[] | null;
};

/** A match, shaped like the facts this app stores. Null is "StashDB does not know". */
export type StashDbPerformer = {
  id: string;
  name: string;
  disambiguation: string | null;
  url: string;
  gender: string | null;
  birthdate: string | null;
  country: string | null;
  ethnicity: string | null;
  hairColor: string | null;
  eyeColor: string | null;
  heightCm: number | null;
  measurements: string | null;
  tattoos: string | null;
  piercings: string | null;
  careerStart: number | null;
  careerEnd: number | null;
};

const GENDERS: Record<string, string> = {
  FEMALE: "female",
  MALE: "male",
  TRANSGENDER_FEMALE: "trans_female",
  TRANSGENDER_MALE: "trans_male",
  NON_BINARY: "non_binary",
  INTERSEX: "intersex",
};

/** "BLACK" -> "Black", "MIDDLE_EASTERN" -> "Middle eastern". */
function words(value: string | null): string | null {
  if (!value) return null;
  const text = value.replace(/_/g, " ").toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function countryName(code: string | null): string | null {
  if (!code) return null;
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}

function bodyMods(mods: RawPerformer["tattoos"]): string | null {
  if (!mods || mods.length === 0) return null;
  return mods
    .map((m) => (m.description ? `${m.location} (${m.description})` : m.location))
    .join(", ");
}

export function mapPerformer(raw: RawPerformer): StashDbPerformer {
  const hasSize =
    raw.band_size != null && raw.cup_size && raw.waist_size != null && raw.hip_size != null;
  return {
    id: raw.id,
    name: raw.name,
    disambiguation: raw.disambiguation,
    url: `https://stashdb.org/performers/${raw.id}`,
    gender: raw.gender ? (GENDERS[raw.gender] ?? null) : null,
    // StashDB allows a bare year or year-month; a full date is what the
    // birthdate column holds, so anything shorter is left unknown rather than
    // padded into a day nobody stated.
    birthdate: raw.birth_date && /^\d{4}-\d{2}-\d{2}$/.test(raw.birth_date) ? raw.birth_date : null,
    country: countryName(raw.country),
    ethnicity: words(raw.ethnicity),
    hairColor: words(raw.hair_color),
    eyeColor: words(raw.eye_color),
    heightCm: raw.height,
    measurements: hasSize ? `${raw.band_size}${raw.cup_size}-${raw.waist_size}-${raw.hip_size}` : null,
    tattoos: bodyMods(raw.tattoos),
    piercings: bodyMods(raw.piercings),
    careerStart: raw.career_start_year,
    careerEnd: raw.career_end_year,
  };
}

const SEARCH = `query ($term: String!, $limit: Int) {
  searchPerformer(term: $term, limit: $limit) {
    id name disambiguation gender birth_date country ethnicity eye_color hair_color
    height band_size cup_size waist_size hip_size career_start_year career_end_year
    tattoos { location description }
    piercings { location description }
    images { url width height }
  }
}`;

const FIND_PERFORMER = `query ($id: ID!) {
  findPerformer(id: $id) {
    id name disambiguation gender birth_date country ethnicity eye_color hair_color
    height band_size cup_size waist_size hip_size career_start_year career_end_year
    tattoos { location description }
    piercings { location description }
    images { url width height }
  }
}`;

/** One GraphQL request, with the failures a person can act on turned into messages. */
async function stashDbQuery<T>(
  apiKey: string,
  query: string,
  variables: Record<string, unknown>,
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json", ApiKey: apiKey },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new StashDbError("Could not reach StashDB. Check your internet connection.", 502);
  }
  if (res.status === 401 || res.status === 403) {
    throw new StashDbError("StashDB rejected the API key.", 400);
  }
  if (!res.ok) throw new StashDbError(`StashDB answered with an error (${res.status}).`, 502);

  const body = (await res.json().catch(() => null)) as { data?: T } | null;
  if (!body?.data) {
    throw new StashDbError("StashDB sent an answer this app could not read.", 502);
  }
  return body.data;
}

export async function searchStashDbPerformers(
  apiKey: string,
  term: string,
  limit = 8,
): Promise<StashDbScenePerformer[]> {
  const data = await stashDbQuery<{ searchPerformer?: (RawPerformer & { images?: RawImage[] })[] }>(apiKey, SEARCH, {
    term,
    limit,
  });
  if (!data.searchPerformer) {
    throw new StashDbError("StashDB sent an answer this app could not read.", 502);
  }
  return data.searchPerformer.map((raw) => ({ ...mapPerformer(raw), image: pickLargest(raw.images) }));
}

/** One performer by StashDB id, with their photo; 404 when StashDB has none. */
export async function fetchStashDbPerformer(apiKey: string, id: string): Promise<StashDbScenePerformer> {
  const data = await stashDbQuery<{ findPerformer?: (RawPerformer & { images?: RawImage[] }) | null }>(
    apiKey,
    FIND_PERFORMER,
    { id },
  );
  if (!data.findPerformer) throw new StashDbError("StashDB has no performer with that id.", 404);
  return { ...mapPerformer(data.findPerformer), image: pickLargest(data.findPerformer.images) };
}

/** A scene as StashDB returns it, only the fields asked for below. */
type RawScene = {
  id: string;
  title: string | null;
  details: string | null;
  date: string | null;
  studio: { name: string } | null;
  performers: { performer: { name: string; disambiguation: string | null; gender: string | null } }[];
  tags: { name: string }[];
  images?: RawImage[];
};

type RawImage = { url: string; width: number | null; height: number | null };

/**
 * The scene's cover: the largest landscape image, since video tiles are
 * landscape. A scene with only portrait images gets its largest one, which
 * the thumbnail framing can still pan across. Only https URLs: the server
 * downloads it, and nothing else is a picture StashDB is serving.
 */
export function pickCover(images: RawImage[] | undefined): string | null {
  const usable = (images ?? []).filter((image) => image.url.startsWith("https://"));
  const area = (image: RawImage) => (image.width ?? 0) * (image.height ?? 0);
  const landscape = usable.filter((image) => (image.width ?? 0) >= (image.height ?? 0));
  const pool = landscape.length > 0 ? landscape : usable;
  return pool.reduce<RawImage | null>((best, image) => (best && area(best) >= area(image) ? best : image), null)?.url ?? null;
}

/** A scene match. Names only: what exists in the library is decided by the route. */
export type StashDbScene = {
  id: string;
  title: string | null;
  details: string | null;
  date: string | null;
  url: string;
  /** The cover to offer (see pickCover), or null when StashDB has none. */
  image: string | null;
  studio: string | null;
  performers: string[];
  tags: string[];
};

/**
 * Whether a scene's performer is listed in the results: only those StashDB
 * marks FEMALE. Anyone else is left out, including performers whose gender
 * StashDB does not know.
 */
export function isListedPerformer(gender: string | null): boolean {
  return gender === "FEMALE";
}

export function mapScene(raw: RawScene): StashDbScene {
  return {
    id: raw.id,
    title: raw.title,
    details: raw.details,
    date: raw.date,
    url: `https://stashdb.org/scenes/${raw.id}`,
    image: pickCover(raw.images),
    studio: raw.studio?.name ?? null,
    performers: raw.performers
      .filter((entry) => isListedPerformer(entry.performer.gender))
      .map((entry) => entry.performer.name),
    tags: raw.tags.map((tag) => tag.name),
  };
}

const SEARCH_SCENE = `query ($term: String!, $limit: Int) {
  searchScene(term: $term, limit: $limit) {
    id title details date
    studio { name }
    performers { performer { name disambiguation gender } }
    tags { name }
    images { url width height }
  }
}`;

export async function searchStashDbScenes(
  apiKey: string,
  term: string,
  limit = 8,
): Promise<StashDbScene[]> {
  const data = await stashDbQuery<{ searchScene?: RawScene[] }>(apiKey, SEARCH_SCENE, {
    term,
    limit,
  });
  if (!data.searchScene) {
    throw new StashDbError("StashDB sent an answer this app could not read.", 502);
  }
  return data.searchScene.map(mapScene);
}

/** Large enough for a 4K still; anything bigger is not a cover. */
const MAX_IMAGE_BYTES = 25 * 1024 * 1024;

/**
 * Downloads one image StashDB listed. Only ever called with a URL taken from
 * a StashDB answer the server asked for itself, never one from the page.
 */
export async function downloadStashDbImage(url: string): Promise<Buffer> {
  if (!url.startsWith("https://")) throw new StashDbError("StashDB listed an image this app won't fetch.", 502);
  let res: Response;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), redirect: "follow" });
  } catch {
    throw new StashDbError("Could not download the image from StashDB.", 502);
  }
  if (!res.ok) throw new StashDbError(`StashDB answered with an error (${res.status}).`, 502);
  if (!(res.headers.get("content-type") ?? "").startsWith("image/")) {
    throw new StashDbError("StashDB sent something that isn't an image.", 502);
  }
  const declared = Number(res.headers.get("content-length") ?? 0);
  if (declared > MAX_IMAGE_BYTES) throw new StashDbError("That image is too large.", 502);
  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.length > MAX_IMAGE_BYTES) throw new StashDbError("That image is too large.", 502);
  return buffer;
}

// ---------------------------------------------------------------------------
// One scene in full, for a sync: everything it connects to, by StashDB id.
// ---------------------------------------------------------------------------

/** The largest image, whatever its shape: performer photos are mostly portrait. */
export function pickLargest(images: RawImage[] | undefined): string | null {
  const usable = (images ?? []).filter((image) => image.url.startsWith("https://"));
  const area = (image: RawImage) => (image.width ?? 0) * (image.height ?? 0);
  return usable.reduce<RawImage | null>((best, image) => (best && area(best) >= area(image) ? best : image), null)?.url ?? null;
}

const PERFORMER_FIELDS = `id name disambiguation gender birth_date country ethnicity eye_color hair_color
    height band_size cup_size waist_size hip_size career_start_year career_end_year
    tattoos { location description }
    piercings { location description }
    images { url width height }`;

const FIND_SCENE = `query ($id: ID!) {
  findScene(id: $id) {
    id title details date
    images { url width height }
    studio { id name parent { id name } }
    performers { performer { ${PERFORMER_FIELDS} } }
    tags { name }
  }
}`;

type RawFullScene = {
  id: string;
  title: string | null;
  details: string | null;
  date: string | null;
  images?: RawImage[];
  studio: { id: string; name: string; parent: { id: string; name: string } | null } | null;
  performers: { performer: RawPerformer & { images?: RawImage[] } }[];
  tags: { name: string }[];
};

/** A performer in a scene, with their facts and the photo StashDB has for them. */
export type StashDbScenePerformer = StashDbPerformer & { image: string | null };

/** A scene with everything a sync can fill in, linked by StashDB ids. */
export type StashDbFullScene = {
  id: string;
  title: string | null;
  details: string | null;
  /** A full YYYY-MM-DD date, or null: a bare year or month is not a day. */
  date: string | null;
  url: string;
  image: string | null;
  studio: { id: string; name: string; network: { id: string; name: string } | null } | null;
  /** Only those StashDB marks female, as in the search (see isListedPerformer). */
  performers: StashDbScenePerformer[];
  tags: string[];
};

export function mapFullScene(raw: RawFullScene): StashDbFullScene {
  return {
    id: raw.id,
    title: raw.title,
    details: raw.details,
    date: raw.date && /^\d{4}-\d{2}-\d{2}$/.test(raw.date) ? raw.date : null,
    url: `https://stashdb.org/scenes/${raw.id}`,
    image: pickCover(raw.images),
    studio: raw.studio
      ? {
          id: raw.studio.id,
          name: raw.studio.name,
          network: raw.studio.parent ? { id: raw.studio.parent.id, name: raw.studio.parent.name } : null,
        }
      : null,
    performers: raw.performers
      .filter((entry) => isListedPerformer(entry.performer.gender))
      .map((entry) => ({ ...mapPerformer(entry.performer), image: pickLargest(entry.performer.images) })),
    tags: raw.tags.map((tag) => tag.name),
  };
}

/** One scene by its StashDB id; 404 when StashDB has no such scene. */
export async function fetchStashDbScene(apiKey: string, sceneId: string): Promise<StashDbFullScene> {
  const data = await stashDbQuery<{ findScene?: RawFullScene | null }>(apiKey, FIND_SCENE, { id: sceneId });
  if (!data.findScene) throw new StashDbError("StashDB has no scene with that id.", 404);
  return mapFullScene(data.findScene);
}

// ---------------------------------------------------------------------------
// Recent scenes, for new releases from who you follow.
// ---------------------------------------------------------------------------

const RECENT_SCENES = `query ($input: SceneQueryInput!) {
  queryScenes(input: $input) {
    count
    scenes {
      id title date
      images { url width height }
      studio { id name }
      performers { performer { id name gender } }
    }
  }
}`;

type RawRecentScene = {
  id: string;
  title: string | null;
  date: string | null;
  images?: RawImage[];
  studio: { id: string; name: string } | null;
  performers: { performer: { id: string; name: string; gender: string | null } }[];
};

export type StashDbRelease = {
  id: string;
  title: string | null;
  /** Full YYYY-MM-DD, or null when StashDB gives less. */
  date: string | null;
  image: string | null;
  studio: { id: string; name: string } | null;
  /** Every performer's StashDB id, to match whoever is followed. */
  performerIds: string[];
  /** The names shown: only those listed, as in the search (see isListedPerformer). */
  performerNames: string[];
  /** Everyone in it, with their ids. */
  cast: { id: string; name: string; gender: string | null }[];
};

function mapRelease(raw: RawRecentScene): StashDbRelease {
  return {
    id: raw.id,
    title: raw.title,
    date: raw.date && /^\d{4}-\d{2}-\d{2}$/.test(raw.date) ? raw.date : null,
    image: pickCover(raw.images),
    studio: raw.studio ? { id: raw.studio.id, name: raw.studio.name } : null,
    performerIds: raw.performers.map((p) => p.performer.id),
    performerNames: raw.performers.filter((p) => isListedPerformer(p.performer.gender)).map((p) => p.performer.name),
    cast: raw.performers.map((p) => ({ id: p.performer.id, name: p.performer.name, gender: p.performer.gender })),
  };
}

async function queryScenePage(
  apiKey: string,
  by: { performer: string } | { studio: string },
  perPage: number,
  page: number,
): Promise<{ count: number; scenes: StashDbRelease[] }> {
  const filter =
    "performer" in by
      ? { performers: { value: [by.performer], modifier: "INCLUDES" } }
      : { studios: { value: [by.studio], modifier: "INCLUDES" } };
  const data = await stashDbQuery<{ queryScenes?: { count?: number; scenes: RawRecentScene[] } }>(apiKey, RECENT_SCENES, {
    input: { ...filter, sort: "DATE", direction: "DESC", per_page: perPage, page },
  });
  const scenes = (data.queryScenes?.scenes ?? []).map(mapRelease);
  return { count: data.queryScenes?.count ?? scenes.length, scenes };
}

/** A performer's or a studio's latest scenes on StashDB, newest first. */
export async function fetchRecentScenes(
  apiKey: string,
  by: { performer: string } | { studio: string },
  perPage = 10,
): Promise<StashDbRelease[]> {
  return (await queryScenePage(apiKey, by, perPage, 1)).scenes;
}

/** A page of the catalogue: as many as StashDB allows in one request. */
const CATALOGUE_PAGE = 100;
/** Enough for any performer's real catalogue, and a bound on the work. */
export const CATALOGUE_LIMIT = 1000;

/**
 * Every scene of a performer on StashDB, newest first, a page at a time with
 * a pause between pages. Stops at CATALOGUE_LIMIT; `total` is StashDB's own
 * count, which may be more.
 */
export async function fetchPerformerCatalogue(
  apiKey: string,
  performerId: string,
  pauseMs = 300,
): Promise<{ total: number; scenes: StashDbRelease[] }> {
  const scenes: StashDbRelease[] = [];
  let total = 0;
  for (let page = 1; scenes.length < CATALOGUE_LIMIT; page++) {
    if (page > 1 && pauseMs > 0) await new Promise((r) => setTimeout(r, pauseMs));
    const result = await queryScenePage(apiKey, { performer: performerId }, CATALOGUE_PAGE, page);
    total = result.count;
    scenes.push(...result.scenes);
    if (result.scenes.length < CATALOGUE_PAGE || scenes.length >= total) break;
  }
  return { total, scenes: scenes.slice(0, CATALOGUE_LIMIT) };
}

const QUERY_STUDIOS = `query ($input: StudioQueryInput!) {
  queryStudios(input: $input) {
    studios {
      id name
      parent { name }
      images { url width height }
      urls { url }
    }
  }
}`;

export type StashDbStudio = {
  id: string;
  name: string;
  /** The network it belongs to, to tell apart studios with similar names. */
  parent: string | null;
  image: string | null;
  url: string | null;
};

type RawStudio = {
  id: string;
  name: string;
  parent: { name: string } | null;
  images?: RawImage[];
  urls?: { url: string }[];
};

/** Studios on StashDB whose name matches, for linking one of ours. */
export async function searchStashDbStudios(apiKey: string, term: string, limit = 12): Promise<StashDbStudio[]> {
  const data = await stashDbQuery<{ queryStudios?: { studios: RawStudio[] } }>(apiKey, QUERY_STUDIOS, {
    input: { name: term, per_page: limit, page: 1, sort: "NAME", direction: "ASC" },
  });
  if (!data.queryStudios) throw new StashDbError("StashDB sent an answer this app could not read.", 502);
  return data.queryStudios.studios.map((raw) => ({
    id: raw.id,
    name: raw.name,
    parent: raw.parent?.name ?? null,
    image: pickLargest(raw.images),
    url: raw.urls?.[0]?.url ?? null,
  }));
}
