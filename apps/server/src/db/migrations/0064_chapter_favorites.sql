CREATE TABLE "profile_chapter_favorites" (
	"profile_id" integer NOT NULL,
	"media_item_id" integer NOT NULL,
	"start_seconds" integer NOT NULL,
	"title" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "profile_chapter_favorites_profile_id_media_item_id_start_seconds_pk" PRIMARY KEY("profile_id","media_item_id","start_seconds")
);
--> statement-breakpoint
ALTER TABLE "profile_chapter_favorites" ADD CONSTRAINT "profile_chapter_favorites_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "profile_chapter_favorites" ADD CONSTRAINT "profile_chapter_favorites_media_item_id_media_items_id_fk" FOREIGN KEY ("media_item_id") REFERENCES "public"."media_items"("id") ON DELETE cascade ON UPDATE no action;