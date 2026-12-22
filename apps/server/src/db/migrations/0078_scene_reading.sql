CREATE TABLE "scene_label_vectors" (
	"model" text NOT NULL,
	"label" text NOT NULL,
	"prompt" text NOT NULL,
	"embedding" jsonb NOT NULL,
	CONSTRAINT "scene_label_vectors_model_label_pk" PRIMARY KEY("model","label")
);
--> statement-breakpoint
CREATE TABLE "video_readings" (
	"media_item_id" integer PRIMARY KEY NOT NULL,
	"chapters" jsonb,
	"frames_key" text,
	"loudness" jsonb,
	"loudness_done" boolean DEFAULT false NOT NULL,
	"read_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "video_readings" ADD CONSTRAINT "video_readings_media_item_id_media_items_id_fk" FOREIGN KEY ("media_item_id") REFERENCES "public"."media_items"("id") ON DELETE cascade ON UPDATE no action;