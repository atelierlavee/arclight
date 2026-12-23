CREATE TABLE "position_checks" (
	"position" text PRIMARY KEY NOT NULL,
	"examples" integer NOT NULL,
	"videos" integer NOT NULL,
	"support" integer NOT NULL,
	"precision_video" real NOT NULL,
	"precision_studio" real NOT NULL,
	"recognised" boolean NOT NULL,
	"example_videos" integer NOT NULL,
	"checked_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "video_readings" ADD COLUMN "positions_key" text;