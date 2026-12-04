CREATE TABLE "stashdb_catalogue_checks" (
	"performer_stashdb_id" text PRIMARY KEY NOT NULL,
	"checked_at" timestamp DEFAULT now() NOT NULL,
	"total" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "stashdb_scenes" (
	"scene_id" text PRIMARY KEY NOT NULL,
	"title" text,
	"date" date,
	"image" text,
	"studio_name" text,
	"studio_stashdb_id" text,
	"performer_names" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"performer_stashdb_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"fetched_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "stashdb_scenes_performers_idx" ON "stashdb_scenes" USING gin ("performer_stashdb_ids");