CREATE TABLE "map_clusters" (
	"id" integer PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"custom_name" text,
	"x" real NOT NULL,
	"y" real NOT NULL,
	"size" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "map_meta" (
	"id" integer PRIMARY KEY NOT NULL,
	"built_at" timestamp with time zone NOT NULL,
	"laid_out" integer NOT NULL,
	"source" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "map_points" (
	"media_item_id" integer PRIMARY KEY NOT NULL,
	"x" real NOT NULL,
	"y" real NOT NULL,
	"cluster" integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE "map_points" ADD CONSTRAINT "map_points_media_item_id_media_items_id_fk" FOREIGN KEY ("media_item_id") REFERENCES "public"."media_items"("id") ON DELETE cascade ON UPDATE no action;