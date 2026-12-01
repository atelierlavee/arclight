ALTER TABLE "media_items" ADD COLUMN "stashdb_scene_id" text;--> statement-breakpoint
ALTER TABLE "media_items" ADD COLUMN "stashdb_synced_at" timestamp;--> statement-breakpoint
ALTER TABLE "performers" ADD COLUMN "stashdb_id" text;--> statement-breakpoint
ALTER TABLE "studios" ADD COLUMN "stashdb_id" text;--> statement-breakpoint
CREATE UNIQUE INDEX "performers_stashdb_id_idx" ON "performers" USING btree ("stashdb_id");--> statement-breakpoint
CREATE UNIQUE INDEX "studios_stashdb_id_idx" ON "studios" USING btree ("stashdb_id");