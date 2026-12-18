-- Performer favourites fold into following: a favourite becomes a follow.
UPDATE "profile_performer_state" SET "followed_at" = now() WHERE "is_favorite" AND "followed_at" IS NULL;--> statement-breakpoint
-- Bookmarks give way to fire marks: each one becomes a mark at the same moment.
INSERT INTO "fire_marks" ("profile_id", "media_item_id", "position_seconds", "created_at")
  SELECT b."profile_id", b."media_item_id", b."position_seconds", b."created_at"
  FROM "bookmarks" b
  WHERE NOT EXISTS (
    SELECT 1 FROM "fire_marks" f
    WHERE f."profile_id" = b."profile_id" AND f."media_item_id" = b."media_item_id" AND f."position_seconds" = b."position_seconds"
  );--> statement-breakpoint
-- A heart on a video is 5 stars from now on: hearted videos become 5★, and
-- the heart then follows the rating. Photos keep their heart as it is.
UPDATE "profile_item_state" pis SET "rating" = 5
  FROM "media_items" mi JOIN "media_item_types" mt ON mt."id" = mi."item_type_id"
  WHERE pis."media_item_id" = mi."id" AND mt."name" = 'video' AND pis."is_favorite";--> statement-breakpoint
UPDATE "profile_item_state" pis SET "is_favorite" = coalesce(pis."rating" = 5, false)
  FROM "media_items" mi JOIN "media_item_types" mt ON mt."id" = mi."item_type_id"
  WHERE pis."media_item_id" = mi."id" AND mt."name" = 'video';--> statement-breakpoint
-- The vault is gone: its PIN settings go with it.
DELETE FROM "profile_settings" WHERE "key" = 'vault';--> statement-breakpoint
ALTER TABLE "bookmarks" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TABLE "bookmarks" CASCADE;--> statement-breakpoint
DROP INDEX "profile_item_state_hidden_idx";--> statement-breakpoint
ALTER TABLE "profile_item_state" DROP COLUMN "hidden_at";--> statement-breakpoint
ALTER TABLE "profile_item_state" DROP COLUMN "tier";--> statement-breakpoint
ALTER TABLE "profile_item_state" DROP COLUMN "tier_position";--> statement-breakpoint
ALTER TABLE "profile_performer_state" DROP COLUMN "is_favorite";--> statement-breakpoint
ALTER TABLE "profile_performer_state" DROP COLUMN "tier";--> statement-breakpoint
ALTER TABLE "profile_performer_state" DROP COLUMN "tier_position";
