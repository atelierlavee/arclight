CREATE TABLE "fire_marks" (
	"id" serial PRIMARY KEY NOT NULL,
	"profile_id" integer NOT NULL,
	"media_item_id" integer NOT NULL,
	"position_seconds" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "profile_sin_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"profile_id" integer NOT NULL,
	"kind" text NOT NULL,
	"ref" text NOT NULL,
	"points" integer NOT NULL,
	"at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "fire_marks" ADD CONSTRAINT "fire_marks_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fire_marks" ADD CONSTRAINT "fire_marks_media_item_id_media_items_id_fk" FOREIGN KEY ("media_item_id") REFERENCES "public"."media_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "profile_sin_events" ADD CONSTRAINT "profile_sin_events_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "fire_marks_profile_item_idx" ON "fire_marks" USING btree ("profile_id","media_item_id");--> statement-breakpoint
CREATE UNIQUE INDEX "profile_sin_events_unique_idx" ON "profile_sin_events" USING btree ("profile_id","kind","ref");--> statement-breakpoint
CREATE INDEX "profile_sin_events_profile_at_idx" ON "profile_sin_events" USING btree ("profile_id","at");