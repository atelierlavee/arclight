ALTER TABLE "stashdb_releases" ADD COLUMN "cast" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "stashdb_scenes" ADD COLUMN "cast" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
-- Cached catalogues predate the cast column: forget when they were fetched,
-- so the next daily run fetches them again with it.
DELETE FROM "stashdb_catalogue_checks";
