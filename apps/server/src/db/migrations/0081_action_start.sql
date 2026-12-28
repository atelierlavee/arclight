ALTER TABLE "media_items" ADD COLUMN "action_start_manual" integer;--> statement-breakpoint
ALTER TABLE "video_readings" ADD COLUMN "action_start" integer;--> statement-breakpoint
ALTER TABLE "video_readings" ADD COLUMN "action_source" text;--> statement-breakpoint
ALTER TABLE "video_readings" ADD COLUMN "action_key" text;
