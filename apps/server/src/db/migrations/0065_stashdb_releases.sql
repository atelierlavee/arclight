CREATE TABLE "profile_release_dismissals" (
	"profile_id" integer NOT NULL,
	"scene_id" text NOT NULL,
	"dismissed_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "profile_release_dismissals_profile_id_scene_id_pk" PRIMARY KEY("profile_id","scene_id")
);
--> statement-breakpoint
CREATE TABLE "stashdb_releases" (
	"scene_id" text PRIMARY KEY NOT NULL,
	"title" text,
	"date" date,
	"image" text,
	"studio_name" text,
	"studio_stashdb_id" text,
	"performer_names" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"performer_stashdb_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"found_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "profile_release_dismissals" ADD CONSTRAINT "profile_release_dismissals_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "stashdb_releases_date_idx" ON "stashdb_releases" USING btree ("date");