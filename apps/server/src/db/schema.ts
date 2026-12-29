// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  serial,
  text,
  timestamp,
  type AnyPgColumn,
  uniqueIndex,
  vector
} from "drizzle-orm/pg-core";

export const mediaItemTypes = pgTable("media_item_types", {
  id: serial("id").primaryKey(),
  name: text("name").notNull().unique(), // 'video' | 'photo' | 'folder'
});

export const libraries = pgTable("libraries", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const libraryRoots = pgTable("library_roots", {
  id: serial("id").primaryKey(),
  libraryId: integer("library_id")
    .notNull()
    .references(() => libraries.id),
  path: text("path").notNull().unique(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const series = pgTable("series", {
  id: serial("id").primaryKey(),
  libraryId: integer("library_id")
    .notNull()
    .references(() => libraries.id),
  name: text("name").notNull(),
  nameSource: text("name_source").notNull().default("scanner"),
  // An uploaded cover, under APP_DATA_DIR/series-covers; null for none. It
  // sits on top of the stacked episode stills wherever the series is shown.
  coverFile: text("cover_file"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => [uniqueIndex("series_library_name_unique").on(table.libraryId, table.name)]);

export const mediaItems = pgTable("media_items", {
  id: serial("id").primaryKey(),
  libraryId: integer("library_id")
    .notNull()
    .references(() => libraries.id),
  seriesId: integer("series_id").references(() => series.id),
  parentId: integer("parent_id").references((): AnyPgColumn => mediaItems.id),
  itemTypeId: integer("item_type_id")
    .notNull()
    .references(() => mediaItemTypes.id),
  title: text("title").notNull(),
  // 'filename' while the title is still whatever the scanner derived, then
  // 'user' once it's been edited in the app. Lets a rename on disk update an
  // untouched title without ever clobbering one you actually wrote.
  titleSource: text("title_source").notNull().default("filename"),
  description: text("description"),
  // 'scanner' while the performer set is still whatever the folder layout
  // implied, then 'user' once it's edited in the app. Mirrors titleSource:
  // the folder decides an item's performers until you touch them, then you
  // do — which is what makes "I removed this performer" survive a rescan.
  performersSource: text("performers_source").notNull().default("scanner"),
  // Favourite and rating used to live here. They are per-person, so they
  // moved to profile_item_state (migration 0047).
  studioId: integer("studio_id").references((): AnyPgColumn => studios.id),
  // Same scanner-owns-it-until-you-edit-it contract as titleSource and
  // performersSource.
  studioSource: text("studio_source").notNull().default("scanner"),
  // Filename under APP_DATA_DIR/item-thumbnails of an uploaded override.
  // Null means "use the generated poster". The random suffix in the name is
  // what lets the served URL change when you replace the image.
  // When the scene was released, parsed from the filename. A plain date, not
  // a timestamp: nobody writes a release *time*, and storing one would invite
  // timezone shifts that move a date across midnight.
  releaseDate: date("release_date"),
  // Set on the photos of an album *and* on the video sharing their directory:
  // a scene is the video and its stills together, so the video belonging to
  // the album is true and makes "this album's video" a single lookup.
  albumId: integer("album_id"),
  thumbnailFile: text("thumbnail_file"),
  // How the thumbnail is framed wherever it's shown — tile, hero, hover card.
  // Display only: the image file is never cropped, so re-framing costs no
  // quality and stays adjustable. Same shape as `categories.cover_*`.
  thumbnailPositionX: integer("thumbnail_position_x").notNull().default(50),
  thumbnailPositionY: integer("thumbnail_position_y").notNull().default(50),
  thumbnailScale: integer("thumbnail_scale").notNull().default(100),
  // This item's own tile shape: 'landscape', 'portrait', or null.
  //
  // Nullable on purpose, and null is not a synonym for 'landscape': it means
  // "follow the Appearance setting". Storing the effective shape instead
  // would freeze every item at whatever the global setting happened to be
  // when it was written, so changing that setting later would move nothing —
  // the same mistake `*_source` exists to avoid elsewhere in this table.
  //
  // Display only, like the thumbnail framing above it: no file is touched and
  // no poster is regenerated, so flipping it back costs nothing.
  tileShape: text("tile_shape"),
  // False when the item's file sits in a folder you've removed from the scan
  // list. Distinct from missingSince, which means the file vanished from a
  // folder still being watched — different causes, different fixes. Rows are
  // hidden rather than deleted so re-adding the folder restores everything.
  inScope: boolean("in_scope").notNull().default(true),
  // What kind of thing this is, as opposed to itemTypeId which is the media
  // type (video/photo/folder). Everything scanned starts as a plain "video";
  // "movie" and "series" are set by hand, since nothing in a filename can
  // reliably tell them apart.
  kind: text("kind").notNull().default("video"),
  // Who decided the category: 'scanner' while it follows the studio's
  // default category (library/studioCategory.ts), 'user' once you pick one by
  // hand — after which nothing moves it again. Same contract as studioSource.
  kindSource: text("kind_source").notNull().default("scanner"),
  seasonNumber: integer("season_number"),
  episodeNumber: integer("episode_number"),
  episodeTitle: text("episode_title"),
  // Same scanner-owns-it-until-you-edit-it contract as titleSource, covering
  // the series link and the season/episode numbers together: they are parsed
  // from the filename as one unit, so a user correcting any of them takes
  // ownership of all of them. Without it every rescan silently re-applied
  // whatever the filename implied over a hand-made correction.
  seriesSource: text("series_source").notNull().default("scanner"),
  triagedAt: timestamp("triaged_at"),
  // When the owner marked this item as done: tagged, credited, titled the way
  // they want. Library-wide like triagedAt, but not the same thing — triage
  // clears the inbox of new arrivals, this is a judgement about the metadata.
  organisedAt: timestamp("organised_at"),
  durationSeconds: integer("duration_seconds"),
  // The ThePornDB scene this video was matched to, for its position markers,
  // and when it was last looked up there. checked_at is set whether or not a
  // match was found, so a library-wide fetch does not ask about it again.
  tpdbSceneId: text("tpdb_scene_id"),
  tpdbCheckedAt: timestamp("tpdb_checked_at"),
  // Where the action starts, in seconds, set by hand from the player's More
  // menu (library/actionStart.ts). Shared by every profile and beats any guess.
  actionStartManual: integer("action_start_manual"),
  // Hide logo (library/logoDetect.ts): crop the studio's watermark while
  // this video plays. Null follows the studio's choice; true or false is
  // this video's own, and beats it. Shared by every profile.
  hideLogo: boolean("hide_logo"),
  // The StashDB scene this video was synced from, and when. Re-sync opens
  // straight on it instead of searching again.
  stashdbSceneId: text("stashdb_scene_id"),
  stashdbSyncedAt: timestamp("stashdb_synced_at"),
  takenAt: timestamp("taken_at"),
  extraMetadata: jsonb("extra_metadata"),
  missingSince: timestamp("missing_since"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => [
  // Every foreign key the scanner, cleanup and detail pages filter or join on.
  // Postgres indexes the referenced side of a foreign key but never the
  // referencing side, so without these each "items in this album/series/
  // studio" lookup — and every purge's NOT EXISTS — was a sequential scan.
  index("media_items_album_id_idx").on(table.albumId),
  index("media_items_series_id_idx").on(table.seriesId),
  index("media_items_studio_id_idx").on(table.studioId),
  index("media_items_parent_id_idx").on(table.parentId),
  // The Browse sorts. Without these every page of a sorted view sorted the
  // whole matching set before taking its 50 rows. The default view (newest
  // first, at one folder level) gets its own composite so it reads straight
  // off the index.
  index("media_items_parent_created_idx").on(table.parentId, table.createdAt, table.id),
  index("media_items_created_idx").on(table.createdAt, table.id),
  index("media_items_release_date_idx").on(table.releaseDate, table.id),
  index("media_items_duration_idx").on(table.durationSeconds, table.id),
  index("media_items_title_lower_idx").on(sql`lower(${table.title})`, table.id),
  // Search is ILIKE '%text%', which a b-tree cannot serve. A trigram index
  // can, without changing what search matches (pg_trgm, migration 0068).
  index("media_items_title_trgm_idx").using("gin", sql`${table.title} gin_trgm_ops`),
]);

export const mediaFiles = pgTable("media_files", {
  id: serial("id").primaryKey(),
  mediaItemId: integer("media_item_id")
    .notNull()
    .references(() => mediaItems.id),
  path: text("path").notNull().unique(),
  sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
  mtime: timestamp("mtime").notNull(),
  contentHash: text("content_hash"),
  mimeType: text("mime_type"),
  // Which configured folder this file came from. Null once that folder is
  // removed. Replaces matching on a path prefix, which needed a LIKE pattern
  // built from a user-chosen path — unsafe when a folder name contains _ or %.
  rootId: integer("root_id").references((): AnyPgColumn => libraryRoots.id),
  // A base name chosen by hand (typed in the Inbox, or kept in Sync's
  // review), and the suggested name it was chosen over. While the suggestion
  // still equals nameBasis the hand-picked name stands; once the video's
  // title, studio, date or cast change, the suggestion moves and Sync offers
  // the new one instead. See library/syncNames.ts.
  customName: text("custom_name"),
  nameBasis: text("name_basis"),
  // Why the last rename during a Sync failed (name taken, read-only drive).
  renameError: text("rename_error"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => [
  // The scanner looks up every new file by content hash to tell a move from
  // an addition, and every item page goes item -> file. Both were sequential
  // scans of the whole table.
  index("media_files_content_hash_idx").on(table.contentHash),
  index("media_files_media_item_id_idx").on(table.mediaItemId),
]);

export const scanJobs = pgTable("scan_jobs", {
  id: serial("id").primaryKey(),
  status: text("status").notNull(), // 'running' | 'completed' | 'failed'
  filesScanned: integer("files_scanned").notNull().default(0),
  filesTotal: integer("files_total"),
  // What the scan actually did, for the "What Changed" summary (§15).
  //
  // Counted per file rather than derived afterwards by comparing snapshots:
  // a diff of before and after cannot tell a move from a delete plus an add,
  // and the move case is the one the incremental scanner exists to get right.
  //
  // "Skipped" is a file that was already known and unchanged, which is most
  // of them on every scan after the first. Stated rather than left implicit
  // because a summary reading "+0 New" is otherwise indistinguishable from a
  // scan that failed to look at anything.
  itemsNew: integer("items_new").notNull().default(0),
  itemsUpdated: integer("items_updated").notNull().default(0),
  itemsMoved: integer("items_moved").notNull().default(0),
  itemsMissing: integer("items_missing").notNull().default(0),
  itemsSkipped: integer("items_skipped").notNull().default(0),
  // Files that could not be processed — deleted between the walk and the
  // stat, unreadable, or a probe/DB error. Counted rather than failing the
  // scan: one bad file used to abort (and, worse, crash) the whole run.
  itemsFailed: integer("items_failed").notNull().default(0),
  // Files renamed to match the app before the walk, when the scan was a Sync.
  itemsRenamed: integer("items_renamed").notNull().default(0),
  renamesFailed: integer("renames_failed").notNull().default(0),
  startedAt: timestamp("started_at").defaultNow().notNull(),
  finishedAt: timestamp("finished_at"),
  error: text("error"),
});

export const tags = pgTable("tags", {
  id: serial("id").primaryKey(),
  name: text("name").notNull().unique(),
  color: text("color"),
  // What the tag means, for the tags page. Typed by hand; null is unwritten.
  description: text("description"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

/**
 * Tag families: a row says `tag_id` sits under `parent_id`. A tag may have
 * several parents — "Beach" under both "Outdoor" and "Vacation" — so this is
 * a table rather than a column. Filtering by a tag includes everything under
 * it (library/hierarchy.ts). api/tags.ts refuses a parent that would make a
 * loop; the queries walk with UNION, so even a loop could not make one spin.
 */
export const tagParents = pgTable(
  "tag_parents",
  {
    tagId: integer("tag_id")
      .notNull()
      .references(() => tags.id, { onDelete: "cascade" }),
    parentId: integer("parent_id")
      .notNull()
      .references(() => tags.id, { onDelete: "cascade" }),
  },
  (table) => [
    primaryKey({ columns: [table.tagId, table.parentId] }),
    index("tag_parents_parent_id_idx").on(table.parentId),
  ],
);

export const mediaItemTags = pgTable(
  "media_item_tags",
  {
    mediaItemId: integer("media_item_id")
      .notNull()
      .references(() => mediaItems.id),
    tagId: integer("tag_id")
      .notNull()
      .references(() => tags.id),
    addedAt: timestamp("added_at").defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.mediaItemId, table.tagId] })],
);

export const performers = pgTable(
  "performers",
  {
    id: serial("id").primaryKey(),
    name: text("name").notNull(),
    // Filenames (not paths) of user-uploaded artwork under
    // APP_DATA_DIR/performer-images. Null means nothing was uploaded, and the
    // UI falls back to a frame from one of their videos. The filename carries
    // a random suffix so replacing an image changes the URL and defeats the
    // browser cache without any invalidation logic.
    // Free text about the performer. The only genuinely hand-authored thing
    // here — with no external metadata source, it is the only way this can
    // exist at all. No source column: the scanner writes `name` and nothing
    // else, so there is no ownership to arbitrate.
    bio: text("bio"),
    // Profile facts, all typed in by hand for the same reason as the bio, and
    // all optional: null is "not known", never a default. Gender is one of
    // PERFORMER_GENDERS (api/performerDetails.ts); the rest are free text
    // except where arithmetic needs a number — age from the birthdate, and
    // career years for a range.
    gender: text("gender"),
    birthdate: date("birthdate"),
    country: text("country"),
    ethnicity: text("ethnicity"),
    hairColor: text("hair_color"),
    eyeColor: text("eye_color"),
    heightCm: integer("height_cm"),
    measurements: text("measurements"),
    tattoos: text("tattoos"),
    piercings: text("piercings"),
    careerStart: integer("career_start"),
    careerEnd: integer("career_end"),
    // Favourite moved to profile_performer_state: it is one person's taste,
    // not a fact about the performer.
    // Set when archived: out of the performers grid, the home row, search
    // suggestions and the network graph, but nothing about them is removed —
    // their videos keep the credit and their page still opens. A timestamp
    // rather than a flag so the archived list can say when. Null is active.
    archivedAt: timestamp("archived_at"),
    imageFile: text("image_file"),
    // Framing for the portrait, the same shape as categories and thumbnails.
    // Defaults centre horizontally and sit near the top, matching the
    // `object-top` the cards hardcoded before this was adjustable — faces are
    // usually up there, so it's a better default than dead centre.
    imagePositionX: integer("image_position_x").notNull().default(50),
    imagePositionY: integer("image_position_y").notNull().default(0),
    imageScale: integer("image_scale").notNull().default(100),
    // Separate framing for the round crops (the profile picture, the
    // network graph), which cut far more from a 2:3 portrait than the tiles
    // do. Null until set, and a null falls back to the tile framing above,
    // so nothing changes for a performer until their circle is adjusted.
    avatarPositionX: integer("avatar_position_x"),
    avatarPositionY: integer("avatar_position_y"),
    avatarScale: integer("avatar_scale"),
    bannerFile: text("banner_file"),
    // Which horizontal band of the banner image is visible, as a percentage
    // for CSS object-position. The image is stored uncropped so this stays
    // adjustable forever; 50 is dead centre.
    bannerPositionY: integer("banner_position_y").notNull().default(50),
    // Who brought this performer into existence: 'scanner' for a folder or
    // filename, 'user' for one created by hand. The cleanup that removes
    // performers left with no items only ever touches the scanner's — a
    // performer you typed in before their files arrived has no items by
    // design, and deleting them on the next scan was data loss.
    origin: text("origin").notNull().default("scanner"),
    // The StashDB performer this one is, set by a sync. Matched before the
    // name, so a renamed performer is still recognised.
    stashdbId: text("stashdb_id"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  // Unique on lower(name) rather than a plain .unique(): Postgres unique
  // constraints are case-sensitive, so a folder named "Alice Smith" and a
  // hand-typed "alice smith" would otherwise become two separate performers.
  (table) => [
    uniqueIndex("performers_name_lower_idx").on(sql`lower(${table.name})`),
    uniqueIndex("performers_stashdb_id_idx").on(table.stashdbId),
  ],
);

export const studios = pgTable(
  "studios",
  {
    id: serial("id").primaryKey(),
    name: text("name").notNull(),
    // The network this studio is a site of. One parent at most: a site
    // belongs to one network. Filtering by a studio includes everything
    // under it (library/hierarchy.ts). Set null if the parent goes, so its
    // sites become top-level rather than disappearing with it.
    parentId: integer("parent_id").references((): AnyPgColumn => studios.id, {
      onDelete: "set null",
    }),
    // 'scanner' for one a filename or folder named, 'user' for one created
    // by hand — usually a network, which has no videos of its own and would
    // otherwise be purged as empty after every scan.
    origin: text("origin").notNull().default("scanner"),
    // The home tile (category) this studio's videos are filed under. Null
    // defers to the network above it; with none anywhere up the chain they go
    // to the first category. Set null if the category is deleted.
    defaultCategoryId: integer("default_category_id").references((): AnyPgColumn => categories.id, {
      onDelete: "set null",
    }),
    // The StashDB studio this one is, set by a sync (a network gets its own).
    stashdbId: text("stashdb_id"),
    // Where its watermark sits, as fractions of the frame, once at least
    // three of its videos agree (library/logoDetect.ts). Null until then.
    logoBox: jsonb("logo_box").$type<LogoBox>(),
    // Whether its videos play with that watermark cropped off, unless a
    // video says otherwise (media_items.hide_logo).
    hideLogo: boolean("hide_logo").notNull().default(false),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  // Case-insensitive, same reasoning as performers: "[Vixen]" and a typed
  // "vixen" are one studio, not two.
  (table) => [
    uniqueIndex("studios_name_lower_idx").on(sql`lower(${table.name})`),
    index("studios_parent_id_idx").on(table.parentId),
    uniqueIndex("studios_stashdb_id_idx").on(table.stashdbId),
  ],
);

export const mediaItemPerformers = pgTable(
  "media_item_performers",
  {
    mediaItemId: integer("media_item_id")
      .notNull()
      .references(() => mediaItems.id),
    performerId: integer("performer_id")
      .notNull()
      .references(() => performers.id),
    addedAt: timestamp("added_at").defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.mediaItemId, table.performerId] }),
    // The primary key leads with media_item_id, so it cannot serve "items for
    // this performer" — the performer page, and the purge's NOT EXISTS.
    index("media_item_performers_performer_id_idx").on(table.performerId),
  ],
);

export const collections = pgTable("collections", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description"),
  type: text("type").notNull(), // 'manual' | 'smart'
  smartRule: jsonb("smart_rule"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const collectionItems = pgTable(
  "collection_items",
  {
    collectionId: integer("collection_id")
      .notNull()
      .references(() => collections.id),
    mediaItemId: integer("media_item_id")
      .notNull()
      .references(() => mediaItems.id),
    position: integer("position"),
    addedAt: timestamp("added_at").defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.collectionId, table.mediaItemId] }),
    // Same reason as media_item_performers: the key leads with the other
    // column, so "which collections hold this item" scanned the table.
    index("collection_items_media_item_id_idx").on(table.mediaItemId),
  ],
);

// Generic key/value so a new setting is a new key rather than a migration.
// Values are jsonb because settings are shaped objects, not scalars.
// Home-page categories. Data rather than a constant, so they can be added,
// renamed, reordered and removed without a deploy. Items reference a category
// by slug, so renaming a label never has to touch media_items.
export const categories = pgTable("categories", {
  id: serial("id").primaryKey(),
  slug: text("slug").notNull().unique(),
  label: text("label").notNull(),
  position: integer("position").notNull().default(0),
  coverFile: text("cover_file"),
  // Which horizontal band of the cover the tile shows, as a percentage —
  // the same display-only framing `performers.bannerPositionY` stores. The
  // file is never cropped, so this stays adjustable forever and re-framing
  // costs no image quality.
  coverPositionX: integer("cover_position_x").notNull().default(50),
  coverPositionY: integer("cover_position_y").notNull().default(50),
  // Zoom as a percentage — 100 is the untouched `object-cover` fit. Stored
  // alongside the position because the two together are the framing; neither
  // touches the file.
  coverScale: integer("cover_scale").notNull().default(100),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

/**
 * A directory of photos — a scene's stills, alongside the video they belong to.
 *
 * Stored rather than derived from paths at query time because a browsable
 * section needs stable ids for its URLs, and a filesystem path is neither
 * stable nor URL-safe. Same treatment as performers and studios: derived from
 * the filesystem, kept as rows, purged when nothing references them.
 */
export const albums = pgTable("albums", {
  id: serial("id").primaryKey(),
  // The directory itself. Unique, so a rescan updates rather than duplicates.
  path: text("path").notNull().unique(),
  title: text("title").notNull(),
  performerId: integer("performer_id").references(() => performers.id),
  studioId: integer("studio_id").references(() => studios.id),
  // A photo picked by hand as the album's face. Null means "use the first
  // one", which is what every album starts as — so this is an override, and
  // clearing it goes back to automatic rather than to no cover at all.
  coverItemId: integer("cover_item_id").references(
    (): AnyPgColumn => mediaItems.id,
  ),
  // Which part of the cover the card shows, exactly as categories store it:
  // position as a percentage, zoom as 100 = the untouched object-cover fit.
  // The photo is never cropped, so this stays adjustable forever and costs no
  // image quality. Reset when the cover changes — a frame chosen for one
  // photo means nothing on the next.
  coverPositionX: integer("cover_position_x").notNull().default(50),
  coverPositionY: integer("cover_position_y").notNull().default(50),
  coverScale: integer("cover_scale").notNull().default(100),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

/**
 * Passkeys — in practice, Touch ID on this Mac.
 *
 * The browser holds the private key and does the fingerprint check; all that
 * arrives here is a signature to verify against the public key below. No
 * biometric data is sent, stored, or storable.
 *
 * One row per browser: a credential registered in Safari can't be used by
 * Chrome, so the same Mac may hold several.
 */
export const webauthnCredentials = pgTable("webauthn_credentials", {
  // The credential id the authenticator generated, base64url.
  id: text("id").primaryKey(),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  publicKey: text("public_key").notNull(),
  // The authenticator's own use count, checked to spot a cloned credential.
  counter: integer("counter").notNull().default(0),
  label: text("label").notNull(),
  // The profile that registered it. Signing in accepts any of the account's
  // passkeys (the picker comes after), but unlocking a profile's privacy
  // lock only accepts that profile's own — otherwise a passkey on a shared
  // Mac would unlock everyone's. Nullable only because the column
  // was added to existing rows; migration 0047 backfills them to the owner.
  profileId: integer("profile_id").references((): AnyPgColumn => profiles.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const appSettings = pgTable("app_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const activityEvents = pgTable("activity_events", {
  id: serial("id").primaryKey(),
  type: text("type").notNull(),
  message: text("message").notNull(),
  metadata: jsonb("metadata"),
  mediaItemId: integer("media_item_id").references(() => mediaItems.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => [
  // Both were created by hand in migration 0042 and never declared here, so
  // every `db:generate` saw a schema without them. Declared now so the
  // snapshot matches the database; the migration that introduced the
  // declaration uses IF NOT EXISTS because the indexes are already there.
  index("activity_events_type_idx").on(table.type),
  index("activity_events_created_at_idx").on(table.createdAt.desc()),
]);

export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  username: text("username").notNull().unique(),
  // scrypt, as "<salt-hex>:<derived-key-hex>". Node's crypto has it built in,
  // so this needs no native dependency and no third-party hashing library.
  passwordHash: text("password_hash").notNull(),
  // Authenticator app (TOTP) for resetting a forgotten password. The base32
  // secret the app was set up with; null when none is. Kept apart from the
  // pending one so a half-finished setup never replaces a working secret.
  totpSecret: text("totp_secret"),
  // Generated by "set up", confirmed into totp_secret by the first good code.
  totpPendingSecret: text("totp_pending_secret"),
  // The last time step a code was accepted for, so a code can't be replayed
  // in the seconds it would otherwise still be valid.
  totpLastStep: integer("totp_last_step"),
  // A second password that signs in to an empty-looking library (the decoy
  // profile below), for when someone makes you open the app. Same scrypt
  // format as password_hash; null when no decoy is set.
  decoyPasswordHash: text("decoy_password_hash"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// Server-side sessions rather than a self-contained token: a row can be
// deleted, so "sign out everywhere" is a DELETE instead of a token-blocklist
// scheme bolted on later.
export const sessions = pgTable("sessions", {
  // The cookie value itself — 32 random bytes, hex. Not sequential, so it
  // can't be guessed from another session's id.
  id: text("id").primaryKey(),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  // Who is watching on this session. Null between signing in and picking a
  // profile — the guard then answers everything but the picker with 409
  // profile_required. On the session rather than a cookie of its own so it
  // is server state: a client cannot claim to be a profile it never unlocked.
  profileId: integer("profile_id").references((): AnyPgColumn => profiles.id, { onDelete: "set null" }),
  // Private viewing: while set, nothing watched on this session is recorded
  // (position, plays, watch time, heatmap). On the session so it ends with
  // the sign-out, and in the database so a server restart can't quietly end it.
  privateViewing: boolean("private_viewing").notNull().default(false),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

/**
 * Netflix-style profiles: one account signs in, then picks who is watching.
 *
 * Everything personal — history, favourites, ratings, fire marks,
 * the privacy password, appearance — hangs off a profile, while the library
 * itself stays shared. Exactly one profile per account is the owner, and only
 * the owner manages the library (see auth/ownerRoutes.ts).
 */
export const profiles = pgTable(
  "profiles",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    // The person's own name, for greeting them; optional. `name` stays the
    // profile's handle — unique within the account, shown in the picker.
    firstName: text("first_name"),
    lastName: text("last_name"),
    color: text("color").notNull().default("#6366f1"),
    isOwner: boolean("is_owner").notNull().default(false),
    // Optional 4–8 digit PIN, scrypt-hashed like every other credential.
    // It keeps housemates out of each other's profile, nothing more: the
    // account password is still what gets anyone through the front door.
    pinHash: text("pin_hash"),
    position: integer("position").notNull().default(0),
    // The profile the decoy password signs in to. It sees an empty library,
    // never appears in the picker, and is never offered to a real session.
    // It copies the owner's name, so the name index leaves it out.
    isDecoy: boolean("is_decoy").notNull().default(false),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("profiles_user_name_lower_idx")
      .on(table.userId, sql`lower(${table.name})`)
      .where(sql`not ${table.isDecoy}`),
    uniqueIndex("profiles_one_decoy_idx").on(table.userId).where(sql`${table.isDecoy}`),
    // One owner per account, enforced by the database rather than by every
    // code path that might create or edit a profile remembering to check.
    uniqueIndex("profiles_one_owner_idx").on(table.userId).where(sql`${table.isOwner}`),
  ],
);

/**
 * One profile's relationship with one item: favourite, stars, Watch Later,
 * note.
 *
 * A row only exists once the profile has touched the item, so every read is
 * a LEFT JOIN (or correlated lookup) that treats "no row" as "not favourite,
 * not rated" — see library/profileState.ts.
 */
export const profileItemState = pgTable(
  "profile_item_state",
  {
    profileId: integer("profile_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    mediaItemId: integer("media_item_id")
      .notNull()
      .references(() => mediaItems.id, { onDelete: "cascade" }),
    isFavorite: boolean("is_favorite").notNull().default(false),
    // 1–5 stars, or null for "not rated". Null rather than 0 so an unrated
    // item is never read as a one you rated badly — the sort puts it last and
    // a "rating at least" rule simply leaves it out.
    rating: integer("rating"),
    // How many times this profile has counted this item. Kept beside the
    // history in o_events so the grid and smart rules read one integer rather
    // than counting rows; the two are changed together, in one transaction.
    oCount: integer("o_count").notNull().default(0),
    // On this profile's Watch Later list since then, or null when it is not.
    // A timestamp rather than a flag so the list reads newest-saved first.
    // Cleared when the video is marked watched: the list is a to-do, and a
    // finished item on it is just clutter.
    watchLaterAt: timestamp("watch_later_at"),
    // A private note about the item, this profile's alone. Null when there
    // is none; an empty note is stored as null, never as "".
    note: text("note"),
  },
  (table) => [
    primaryKey({ columns: [table.profileId, table.mediaItemId] }),
    index("profile_item_state_favorite_idx").on(table.profileId).where(sql`${table.isFavorite}`),
    index("profile_item_state_watch_later_idx")
      .on(table.profileId, table.watchLaterAt)
      .where(sql`${table.watchLaterAt} is not null`),
  ],
);

/**
 * One row per time a profile counted an item, so stats can ask when and not
 * only how often. Deleting an item or a profile takes its events with it.
 */
export const oEvents = pgTable(
  "o_events",
  {
    id: serial("id").primaryKey(),
    profileId: integer("profile_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    mediaItemId: integer("media_item_id")
      .notNull()
      .references(() => mediaItems.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    index("o_events_profile_created_idx").on(table.profileId, table.createdAt),
    index("o_events_item_idx").on(table.mediaItemId),
  ],
);

export const profilePerformerState = pgTable(
  "profile_performer_state",
  {
    profileId: integer("profile_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    performerId: integer("performer_id")
      .notNull()
      .references(() => performers.id, { onDelete: "cascade" }),
    // A private note about the performer, as on profile_item_state.
    note: text("note"),
    // Following since then, or null. Followed performers feed the "New from
    // who you follow" row and the Following filter.
    followedAt: timestamp("followed_at"),
  },
  (table) => [primaryKey({ columns: [table.profileId, table.performerId] })],
);

/**
 * One profile's relationship with one studio. Only following so far; a row
 * exists once the profile has followed it. Following a network takes in
 * every site under it.
 */
export const profileStudioState = pgTable(
  "profile_studio_state",
  {
    profileId: integer("profile_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    studioId: integer("studio_id")
      .notNull()
      .references(() => studios.id, { onDelete: "cascade" }),
    followedAt: timestamp("followed_at"),
  },
  (table) => [primaryKey({ columns: [table.profileId, table.studioId] })],
);

/**
 * app_settings, per profile: the keys that are one person's preference or
 * secret rather than the site's (appearance, privacy, achievements).
 * Which key lives where is listed in library/profileSettings.ts.
 */
export const profileSettings = pgTable(
  "profile_settings",
  {
    profileId: integer("profile_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    value: jsonb("value").notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.profileId, table.key] })],
);

// Per profile: where each person got to in each video. Unique on
// (profile, item), so two people half-way through the same film each keep
// their own place.
export const playbackStates = pgTable("playback_states", {
  id: serial("id").primaryKey(),
  profileId: integer("profile_id")
    .notNull()
    .references(() => profiles.id, { onDelete: "cascade" }),
  mediaItemId: integer("media_item_id")
    .notNull()
    .references(() => mediaItems.id),
  positionSeconds: integer("position_seconds").notNull().default(0),
  // Set once a video is played to the end (or marked watched by hand), and
  // cleared when it's un-marked. A nullable timestamp rather than a boolean
  // so "when did I finish this" is answerable later without another column.
  completedAt: timestamp("completed_at"),
  // Incremented on each completion. Cheap to keep, and it's the only signal
  // the app would have for a "most played" view.
  playCount: integer("play_count").notNull().default(0),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => [
  uniqueIndex("playback_states_profile_item_idx").on(table.profileId, table.mediaItemId),
]);

/**
 * How long you watched each video, hour by hour.
 *
 * `playback_states` holds one row per video — where you got to, when you
 * last finished it — so it can say what you've watched but not when. This is
 * the when: the calendar, streaks and monthly recap are all sums over it.
 *
 * Hour buckets rather than one row per play or per progress report: small
 * enough to stay a few thousand rows a year, fine enough that each viewer's
 * own clock can place them in the right day and evening. Stored in UTC; the
 * client converts to local time.
 */
export const watchLog = pgTable(
  "watch_log",
  {
    id: serial("id").primaryKey(),
    profileId: integer("profile_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    mediaItemId: integer("media_item_id")
      .notNull()
      .references(() => mediaItems.id),
    /** The start of the UTC hour this time was watched in. */
    hour: timestamp("hour", { withTimezone: true }).notNull(),
    seconds: integer("seconds").notNull().default(0),
  },
  (table) => [
    uniqueIndex("watch_log_profile_item_hour_idx").on(table.profileId, table.mediaItemId, table.hour),
    index("watch_log_profile_hour_idx").on(table.profileId, table.hour),
  ],
);

export const playbackHeatmap = pgTable(
  "playback_heatmap",
  {
    id: serial("id").primaryKey(),
    profileId: integer("profile_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    mediaItemId: integer("media_item_id")
      .notNull()
      .references(() => mediaItems.id),
    bucket: integer("bucket").notNull(),
    count: integer("count").notNull().default(1),
  },
  (table) => [
    uniqueIndex("playback_heatmap_profile_item_bucket_idx").on(
      table.profileId,
      table.mediaItemId,
      table.bucket,
    ),
  ],
);

/**
 * "This is hot": a moment marked with the fire button while watching.
 *
 * Per profile and unnamed, so they are quick to make and a scene can
 * collect many. They draw the heat strip on the seek bar alongside the replay
 * heatmap, pick a cover frame, and rank Best bits.
 */
export const fireMarks = pgTable(
  "fire_marks",
  {
    id: serial("id").primaryKey(),
    profileId: integer("profile_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    mediaItemId: integer("media_item_id")
      .notNull()
      .references(() => mediaItems.id, { onDelete: "cascade" }),
    positionSeconds: integer("position_seconds").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("fire_marks_profile_item_idx").on(table.profileId, table.mediaItemId)],
);

/**
 * Your cut: the parts of a video a profile never wants to see. Playback
 * jumps over them; the file is never changed. Kept so that a video's cuts
 * never overlap (api/cuts.ts merges them as they are saved).
 */
export const profileCuts = pgTable(
  "profile_cuts",
  {
    id: serial("id").primaryKey(),
    profileId: integer("profile_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    mediaItemId: integer("media_item_id")
      .notNull()
      .references(() => mediaItems.id, { onDelete: "cascade" }),
    // To a tenth of a second: a whole one is a visible flash of the wrong shot.
    startSeconds: doublePrecision("start_seconds").notNull(),
    endSeconds: doublePrecision("end_seconds").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("profile_cuts_profile_item_idx").on(table.profileId, table.mediaItemId)],
);

/**
 * The taste engine (library/taste.ts): videos this profile said "Not for me"
 * to. A strong signal against the video and what it shares with others, and
 * never suggested again until taken back.
 */
export const profileTasteDismissals = pgTable(
  "profile_taste_dismissals",
  {
    profileId: integer("profile_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    mediaItemId: integer("media_item_id")
      .notNull()
      .references(() => mediaItems.id, { onDelete: "cascade" }),
    /**
     * Said while a mood was on: "not for this mood", so it only keeps the
     * video out of that mood (library/tasteMoods.ts). Null is "not for me" at all.
     */
    moodId: integer("mood_id").references(() => tasteMoods.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  // One "not for me" per video and mood, the plain one counting as mood 0.
  (table) => [
    uniqueIndex("profile_taste_dismissals_profile_item_mood_idx").on(
      table.profileId,
      table.mediaItemId,
      sql`coalesce(${table.moodId}, 0)`,
    ),
  ],
);

/**
 * When this profile last reset its taste. Watching, fire marks and "o"s from
 * before it are no longer learned from. Ratings stay: they are deliberate,
 * carry no date, and are yours to change. "Not for me" choices are cleared
 * by the reset itself.
 */
export const profileTaste = pgTable("profile_taste", {
  profileId: integer("profile_id")
    .primaryKey()
    .references(() => profiles.id, { onDelete: "cascade" }),
  /** Null until the first reset: the row can exist just to hold a mood. */
  resetAt: timestamp("reset_at", { withTimezone: true }),
  /** Tonight's mood (library/tasteMoods.ts), on every device until `moodUntil`. */
  moodId: integer("mood_id").references(() => tasteMoods.id, { onDelete: "set null" }),
  moodUntil: timestamp("mood_until", { withTimezone: true }),
  /** The starter moods were made once; deleting them all must not bring them back. */
  moodsSeeded: boolean("moods_seeded").default(false).notNull(),
});

/**
 * A profile's moods for the taste engine (library/tasteMoods.ts): a name, the
 * tags that make a video fit it, and an optional length limit. Six starters
 * are made on first use; each profile edits its own.
 */
export const tasteMoods = pgTable(
  "taste_moods",
  {
    id: serial("id").primaryKey(),
    profileId: integer("profile_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    tagIds: integer("tag_ids").array().default(sql`'{}'::integer[]`).notNull(),
    maxMinutes: integer("max_minutes"),
    position: integer("position").default(0).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("taste_moods_profile_idx").on(table.profileId, table.position)],
);

/**
 * When each mood was on. What a profile did inside a mood's periods is what
 * that mood learns from; `endedAt` is null while it is still on.
 */
export const tasteMoodPeriods = pgTable(
  "taste_mood_periods",
  {
    id: serial("id").primaryKey(),
    profileId: integer("profile_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    moodId: integer("mood_id")
      .notNull()
      .references(() => tasteMoods.id, { onDelete: "cascade" }),
    startedAt: timestamp("started_at", { withTimezone: true }).defaultNow().notNull(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
  },
  (table) => [index("taste_mood_periods_profile_mood_idx").on(table.profileId, table.moodId)],
);

/**
 * The library map (library/map.ts): every video's place on one 2D map where
 * similar scenes sit together, and the named groups it falls into. Shared by
 * every profile (each sees only what it may), rebuilt from the library at any
 * time, so left out of backups.
 */
export const mapPoints = pgTable("map_points", {
  mediaItemId: integer("media_item_id")
    .primaryKey()
    .references(() => mediaItems.id, { onDelete: "cascade" }),
  x: real("x").notNull(),
  y: real("y").notNull(),
  cluster: integer("cluster").notNull(),
});

export const mapClusters = pgTable("map_clusters", {
  id: integer("id").primaryKey(),
  /** The name it was given: by the local model, or from its tags. */
  name: text("name").notNull(),
  /** The owner's own name for it, kept across rebuilds while the group lasts. */
  customName: text("custom_name"),
  x: real("x").notNull(),
  y: real("y").notNull(),
  size: integer("size").notNull(),
});

/** One row: when the map was last laid out in full, and from what. */
export const mapMeta = pgTable("map_meta", {
  id: integer("id").primaryKey(),
  builtAt: timestamp("built_at", { withTimezone: true }).notNull(),
  /** How many videos the full layout placed; newcomers are added beside it. */
  laidOut: integer("laid_out").notNull(),
  /** What the layout was made from: "vectors" (text and pictures) or "details" (tags, muses, studio). */
  source: text("source").notNull(),
});

/**
 * Scene reading (library/sceneReading.ts): what was read from a video's
 * pictures and sound, so every video has chapters and a guess at its hot
 * stretches before anyone has watched it. Rebuilt from other data, so left
 * out of backups.
 */
export const videoReadings = pgTable("video_readings", {
  mediaItemId: integer("media_item_id")
    .primaryKey()
    .references(() => mediaItems.id, { onDelete: "cascade" }),
  /** Chapters cut from the frame vectors: `{ start, end, label }`, label null when unsure. */
  chapters: jsonb("chapters").$type<{ start: number; end: number; label: string | null }[]>(),
  /** Which frames the chapters were read from (model, count, newest row), to notice a re-index. */
  framesKey: text("frames_key"),
  /** Which position check the chapters were named with (library/positionChapters.ts). */
  positionsKey: text("positions_key"),
  /** Loudness in dBFS per fiftieth of the video; null when there's no sound to read. */
  loudness: jsonb("loudness").$type<number[]>(),
  /** The sound has been read (or found missing), so it isn't tried again. */
  loudnessDone: boolean("loudness_done").notNull().default(false),
  /** Where the action probably starts, in seconds (library/actionStart.ts); null when nothing was found. */
  actionStart: integer("action_start"),
  /** What found it: tpdb (its chapters), picture (the frames) or position (the read chapters). */
  actionSource: text("action_source").$type<"tpdb" | "picture" | "position">(),
  /** What the guess was made from (the learned centres and this video's chapters), to notice a change. */
  actionKey: text("action_key"),
  readAt: timestamp("read_at", { withTimezone: true }).defaultNow().notNull(),
});

/** A watermark's place in the frame, every value a fraction of its width or height. */
export type LogoBox = { x: number; y: number; w: number; h: number };

/**
 * Logo detection (library/logoDetect.ts): where each video's watermark sits,
 * found by looking for a patch in a corner that stays still while the rest of
 * the picture changes. Rebuilt from the files, so left out of backups.
 */
export const videoLogos = pgTable("video_logos", {
  mediaItemId: integer("media_item_id")
    .primaryKey()
    .references(() => mediaItems.id, { onDelete: "cascade" }),
  /** The watermark's box; null when none was found or the video couldn't tell. */
  box: jsonb("box").$type<LogoBox>(),
  /** Which file and which version of the check it was read with, to notice a change of either. */
  framesKey: text("frames_key"),
  checkedAt: timestamp("checked_at", { withTimezone: true }).defaultNow().notNull(),
});

/**
 * The position-chapter self-check (library/positionChapters.ts): for each
 * position learned from ThePornDB chapters, how often a guess of it was right
 * with its video and with its studio left out, and whether it is named.
 * Rebuilt whole on every check; left out of backups.
 */
export const positionChecks = pgTable("position_checks", {
  position: text("position").primaryKey(),
  /** Example frames and the videos they came from. */
  examples: integer("examples").notNull(),
  videos: integer("videos").notNull(),
  /** Confident held-out guesses of this position. */
  support: integer("support").notNull(),
  precisionVideo: real("precision_video").notNull(),
  precisionStudio: real("precision_studio").notNull(),
  recognised: boolean("recognised").notNull(),
  /** Chaptered videos the check learned from, to notice when there are a tenth more. */
  exampleVideos: integer("example_videos").notNull(),
  checkedAt: timestamp("checked_at", { withTimezone: true }).notNull(),
});

/**
 * Sin: the points behind ranks and seasons, one row per award.
 *
 * Unique on (profile, kind, ref) so an award can only ever be paid once —
 * "finished video 12 on 2026-12-17" is kind `finish`, ref `12:2026-12-17` —
 * and recalculating from history is safe to repeat. `at` is when it was
 * earned, which decides the season it counts towards.
 */
export const profileSinEvents = pgTable(
  "profile_sin_events",
  {
    id: serial("id").primaryKey(),
    profileId: integer("profile_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    ref: text("ref").notNull(),
    points: integer("points").notNull(),
    at: timestamp("at", { withTimezone: true }).notNull(),
  },
  (table) => [
    uniqueIndex("profile_sin_events_unique_idx").on(table.profileId, table.kind, table.ref),
    index("profile_sin_events_profile_at_idx").on(table.profileId, table.at),
  ],
);

/**
 * Named stretches of a video — the positions or acts in a scene — drawn as
 * segments along the seek bar, as ThePornDB lists them.
 *
 * Library data, not per profile: they describe the video, like its tags, so
 * every profile sees the same ones. Personal moments stay in `fire_marks`.
 *
 * `end_seconds` is null when ThePornDB gave only a start; the segment then
 * runs to the next marker.
 */
export const mediaItemMarkers = pgTable(
  "media_item_markers",
  {
    id: serial("id").primaryKey(),
    mediaItemId: integer("media_item_id")
      .notNull()
      .references(() => mediaItems.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    startSeconds: integer("start_seconds").notNull(),
    endSeconds: integer("end_seconds"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [index("media_item_markers_item_idx").on(table.mediaItemId, table.startSeconds)],
);

/**
 * A profile's favourite chapters. Keyed by where the chapter starts rather
 * than the marker row: a re-sync replaces a video's markers with new rows,
 * and a favourite has to outlive that.
 */
export const profileChapterFavorites = pgTable(
  "profile_chapter_favorites",
  {
    profileId: integer("profile_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    mediaItemId: integer("media_item_id")
      .notNull()
      .references(() => mediaItems.id, { onDelete: "cascade" }),
    startSeconds: integer("start_seconds").notNull(),
    // The chapter's name when it was favourited, so a list of favourites
    // still reads right if the markers change.
    title: text("title").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.profileId, table.mediaItemId, table.startSeconds] })],
);

/**
 * Recent StashDB scenes from performers and studios someone follows, found
 * by the daily check (library/stashdbReleases.ts). One row per scene, shared
 * by every profile: which ones a profile sees depends on what it follows,
 * worked out when the feed asks, by the StashDB ids kept here.
 */
/** One person in a StashDB scene, as kept with the scene. */
export type StashDbCastMember = { id: string; name: string; gender: string | null };

export const stashdbReleases = pgTable(
  "stashdb_releases",
  {
    sceneId: text("scene_id").primaryKey(),
    title: text("title"),
    date: date("date"),
    image: text("image"),
    studioName: text("studio_name"),
    studioStashdbId: text("studio_stashdb_id"),
    performerNames: jsonb("performer_names").$type<string[]>().notNull().default([]),
    performerStashdbIds: jsonb("performer_stashdb_ids").$type<string[]>().notNull().default([]),
    // Everyone in the scene, with their StashDB id: performer_names keeps only
    // those listed (see isListedPerformer), so the two can't be zipped.
    cast: jsonb("cast").$type<StashDbCastMember[]>().notNull().default([]),
    foundAt: timestamp("found_at").defaultNow().notNull(),
  },
  (table) => [index("stashdb_releases_date_idx").on(table.date)],
);

/**
 * Every scene of a linked performer on StashDB, kept so "what you don't have"
 * (library/missingScenes.ts) can be answered without asking StashDB each
 * time. Separate from stashdb_releases, which only keeps recent scenes and
 * prunes the rest. Shared by every profile, like the releases.
 */
export const stashdbScenes = pgTable(
  "stashdb_scenes",
  {
    sceneId: text("scene_id").primaryKey(),
    title: text("title"),
    date: date("date"),
    image: text("image"),
    studioName: text("studio_name"),
    studioStashdbId: text("studio_stashdb_id"),
    performerNames: jsonb("performer_names").$type<string[]>().notNull().default([]),
    performerStashdbIds: jsonb("performer_stashdb_ids").$type<string[]>().notNull().default([]),
    cast: jsonb("cast").$type<StashDbCastMember[]>().notNull().default([]),
    fetchedAt: timestamp("fetched_at").defaultNow().notNull(),
  },
  (table) => [index("stashdb_scenes_performers_idx").using("gin", table.performerStashdbIds)],
);

/** When each linked performer's StashDB catalogue was last fetched, and how big it was. */
export const stashdbCatalogueChecks = pgTable("stashdb_catalogue_checks", {
  performerStashdbId: text("performer_stashdb_id").primaryKey(),
  checkedAt: timestamp("checked_at").defaultNow().notNull(),
  total: integer("total").notNull().default(0),
});

/** Releases a profile has dismissed from its feed. */
export const profileReleaseDismissals = pgTable(
  "profile_release_dismissals",
  {
    profileId: integer("profile_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    sceneId: text("scene_id").notNull(),
    dismissedAt: timestamp("dismissed_at").defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.profileId, table.sceneId] })],
);

/**
 * One embedding per scene: its title, studio, performers, tags and chapters
 * turned into 768 numbers by the embedding model (ai/sceneText.ts), so
 * "More like this" can rank by meaning rather than exact matches.
 *
 * model + source_hash say what made it: a different model or changed
 * metadata makes the row stale, and the embedding queue redoes it.
 */
export const mediaItemEmbeddings = pgTable(
  "media_item_embeddings",
  {
    mediaItemId: integer("media_item_id")
      .primaryKey()
      .references(() => mediaItems.id, { onDelete: "cascade" }),
    model: text("model").notNull(),
    sourceHash: text("source_hash").notNull(),
    embedding: vector("embedding", { dimensions: 768 }).notNull(),
    embeddedAt: timestamp("embedded_at").defaultNow().notNull(),
  },
  (table) => [
    index("media_item_embeddings_hnsw_idx").using(
      "hnsw",
      table.embedding.op("vector_cosine_ops"),
    ),
  ],
);
/** An action the chatbot suggested, and what became of it. */
export type AiChatAction = {
  type: "watchLater" | "addToCollection" | "createSmartCollection" | "queue" | "play" | "follow" | "setMood" | "remember" | "forget";
  /** Everything the client needs to carry it out; checked when it was proposed. */
  [key: string]: unknown;
  /** Null until the person confirms or cancels it. */
  outcome?: "confirmed" | "cancelled" | null;
};

/**
 * Ask in ⌘K: one profile's saved conversations with the chatbot (ai/ask/).
 *
 * Per profile and never shared. Nothing is saved for the decoy or while
 * private viewing is on, old threads are pruned after the profile's chosen
 * time (ai/ask/chats.ts), and backups leave the rows out (backup/create.ts):
 * the questions are the most explicit text the app holds.
 */
export const aiChats = pgTable(
  "ai_chats",
  {
    id: serial("id").primaryKey(),
    profileId: integer("profile_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [index("ai_chats_profile_updated_idx").on(table.profileId, table.updatedAt.desc())],
);

export const aiChatMessages = pgTable(
  "ai_chat_messages",
  {
    id: serial("id").primaryKey(),
    chatId: integer("chat_id")
      .notNull()
      .references(() => aiChats.id, { onDelete: "cascade" }),
    role: text("role").$type<"user" | "assistant">().notNull(),
    text: text("text").notNull(),
    /**
     * The videos the answer showed, by id. Only ids: reopening the thread
     * fetches them again, so they are current and anything since hidden or
     * deleted simply drops out.
     */
    itemIds: jsonb("item_ids").$type<number[]>().notNull().default([]),
    actions: jsonb("actions").$type<AiChatAction[]>().notNull().default([]),
    /** A page with the fuller view of the answer, such as /wanted. */
    link: text("link"),
    /**
     * Photos and video moments the answer showed (visual search), by id and
     * second. Re-fetched on reopening, like itemIds.
     */
    visual: jsonb("visual").$type<AiChatVisual>().notNull().default({ photos: [], moments: [] }),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [index("ai_chat_messages_chat_idx").on(table.chatId, table.id)],
);

/**
 * What Ask remembers about a profile: a few short lines the person wrote or
 * confirmed themselves, read to the model with every question
 * (ai/ask/memories.ts). Never inferred from watching, never set for the
 * decoy, and kept in backups, like notes.
 */
export const askMemories = pgTable(
  "ask_memories",
  {
    id: serial("id").primaryKey(),
    profileId: integer("profile_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    text: text("text").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("ask_memories_profile_idx").on(table.profileId, table.id)],
);

/** What an Ask answer showed from visual search. */
export type AiChatVisual = { photos: number[]; moments: { id: number; at: number }[] };

/**
 * Visual search (ai/clip.ts): which items have been looked at by the image
 * model, and with what result. One row per photo or video, so the queue
 * knows what's done even when a video yielded no frames or a photo couldn't
 * be decoded, and doesn't retry those on every pass. Stale when the model or
 * the source (file hash, length) changes.
 */
export const visualIndex = pgTable("visual_index", {
  mediaItemId: integer("media_item_id")
    .primaryKey()
    .references(() => mediaItems.id, { onDelete: "cascade" }),
  model: text("model").notNull(),
  sourceHash: text("source_hash").notNull(),
  ok: boolean("ok").notNull(),
  indexedAt: timestamp("indexed_at").defaultNow().notNull(),
});

/** One vector per photo, from its thumbnail. Needs pgvector (ai/vectorStore.ts). */
export const photoEmbeddings = pgTable(
  "photo_embeddings",
  {
    mediaItemId: integer("media_item_id")
      .primaryKey()
      .references(() => mediaItems.id, { onDelete: "cascade" }),
    model: text("model").notNull(),
    embedding: vector("embedding", { dimensions: 512 }).notNull(),
  },
  (table) => [index("photo_embeddings_hnsw_idx").using("hnsw", table.embedding.op("vector_cosine_ops"))],
);

/**
 * Vectors for moments in a video, from its seek-bar frames: one every ~10 s,
 * with runs of near-identical frames kept once. Needs pgvector.
 */
export const videoFrameEmbeddings = pgTable(
  "video_frame_embeddings",
  {
    id: serial("id").primaryKey(),
    mediaItemId: integer("media_item_id")
      .notNull()
      .references(() => mediaItems.id, { onDelete: "cascade" }),
    /** The moment the frame shows, in whole seconds from the start. */
    atSeconds: integer("at_seconds").notNull(),
    model: text("model").notNull(),
    embedding: vector("embedding", { dimensions: 512 }).notNull(),
  },
  (table) => [
    index("video_frame_embeddings_item_idx").on(table.mediaItemId),
    index("video_frame_embeddings_hnsw_idx").using("hnsw", table.embedding.op("vector_cosine_ops")),
  ],
);
