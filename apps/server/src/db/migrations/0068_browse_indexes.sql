-- pg_trgm is a trusted extension (Postgres 13+), so the database owner can
-- create it without superuser. Needed by the title trigram index below.
CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
CREATE INDEX "media_items_parent_created_idx" ON "media_items" USING btree ("parent_id","created_at","id");--> statement-breakpoint
CREATE INDEX "media_items_created_idx" ON "media_items" USING btree ("created_at","id");--> statement-breakpoint
CREATE INDEX "media_items_release_date_idx" ON "media_items" USING btree ("release_date","id");--> statement-breakpoint
CREATE INDEX "media_items_duration_idx" ON "media_items" USING btree ("duration_seconds","id");--> statement-breakpoint
CREATE INDEX "media_items_title_lower_idx" ON "media_items" USING btree (lower("title"),"id");--> statement-breakpoint
CREATE INDEX "media_items_title_trgm_idx" ON "media_items" USING gin ("title" gin_trgm_ops);