CREATE TABLE "video_logos" (
	"media_item_id" integer PRIMARY KEY NOT NULL,
	"box" jsonb,
	"frames_key" text,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "video_logos" ADD CONSTRAINT "video_logos_media_item_id_media_items_id_fk" FOREIGN KEY ("media_item_id") REFERENCES "public"."media_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studios" ADD COLUMN "logo_box" jsonb;--> statement-breakpoint
ALTER TABLE "studios" ADD COLUMN "hide_logo" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "media_items" ADD COLUMN "hide_logo" boolean;
