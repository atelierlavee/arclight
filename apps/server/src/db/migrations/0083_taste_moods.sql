CREATE TABLE "taste_moods" (
	"id" serial PRIMARY KEY NOT NULL,
	"profile_id" integer NOT NULL,
	"name" text NOT NULL,
	"tag_ids" integer[] DEFAULT '{}'::integer[] NOT NULL,
	"max_minutes" integer,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "taste_mood_periods" (
	"id" serial PRIMARY KEY NOT NULL,
	"profile_id" integer NOT NULL,
	"mood_id" integer NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "profile_taste_dismissals" DROP CONSTRAINT "profile_taste_dismissals_profile_id_media_item_id_pk";--> statement-breakpoint
ALTER TABLE "profile_taste" ALTER COLUMN "reset_at" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "profile_taste" ADD COLUMN "mood_id" integer;--> statement-breakpoint
ALTER TABLE "profile_taste" ADD COLUMN "mood_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "profile_taste" ADD COLUMN "moods_seeded" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "profile_taste_dismissals" ADD COLUMN "mood_id" integer;--> statement-breakpoint
ALTER TABLE "taste_moods" ADD CONSTRAINT "taste_moods_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "taste_mood_periods" ADD CONSTRAINT "taste_mood_periods_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "taste_mood_periods" ADD CONSTRAINT "taste_mood_periods_mood_id_taste_moods_id_fk" FOREIGN KEY ("mood_id") REFERENCES "public"."taste_moods"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "taste_moods_profile_idx" ON "taste_moods" USING btree ("profile_id","position");--> statement-breakpoint
CREATE INDEX "taste_mood_periods_profile_mood_idx" ON "taste_mood_periods" USING btree ("profile_id","mood_id");--> statement-breakpoint
ALTER TABLE "profile_taste" ADD CONSTRAINT "profile_taste_mood_id_taste_moods_id_fk" FOREIGN KEY ("mood_id") REFERENCES "public"."taste_moods"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "profile_taste_dismissals" ADD CONSTRAINT "profile_taste_dismissals_mood_id_taste_moods_id_fk" FOREIGN KEY ("mood_id") REFERENCES "public"."taste_moods"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "profile_taste_dismissals_profile_item_mood_idx" ON "profile_taste_dismissals" USING btree ("profile_id","media_item_id",coalesce("mood_id", 0));
