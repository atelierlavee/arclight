CREATE TABLE "visual_index" (
	"media_item_id" integer PRIMARY KEY NOT NULL,
	"model" text NOT NULL,
	"source_hash" text NOT NULL,
	"ok" boolean NOT NULL,
	"indexed_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "visual_index" ADD CONSTRAINT "visual_index_media_item_id_media_items_id_fk" FOREIGN KEY ("media_item_id") REFERENCES "public"."media_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_chat_messages" ADD COLUMN "visual" jsonb DEFAULT '{"photos":[],"moments":[]}'::jsonb NOT NULL;--> statement-breakpoint
-- The vector tables only with pgvector, as in 0073; ai/vectorStore.ts
-- creates them later if pgvector arrives after this has run.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector') THEN
    EXECUTE 'CREATE TABLE "photo_embeddings" (
      "media_item_id" integer PRIMARY KEY NOT NULL,
      "model" text NOT NULL,
      "embedding" vector(512) NOT NULL
    )';
    EXECUTE 'CREATE TABLE "video_frame_embeddings" (
      "id" serial PRIMARY KEY NOT NULL,
      "media_item_id" integer NOT NULL,
      "at_seconds" integer NOT NULL,
      "model" text NOT NULL,
      "embedding" vector(512) NOT NULL
    )';
    EXECUTE 'ALTER TABLE "photo_embeddings" ADD CONSTRAINT "photo_embeddings_media_item_id_media_items_id_fk" FOREIGN KEY ("media_item_id") REFERENCES "public"."media_items"("id") ON DELETE cascade ON UPDATE no action';
    EXECUTE 'ALTER TABLE "video_frame_embeddings" ADD CONSTRAINT "video_frame_embeddings_media_item_id_media_items_id_fk" FOREIGN KEY ("media_item_id") REFERENCES "public"."media_items"("id") ON DELETE cascade ON UPDATE no action';
    EXECUTE 'CREATE INDEX "photo_embeddings_hnsw_idx" ON "photo_embeddings" USING hnsw ("embedding" vector_cosine_ops)';
    EXECUTE 'CREATE INDEX "video_frame_embeddings_item_idx" ON "video_frame_embeddings" USING btree ("media_item_id")';
    EXECUTE 'CREATE INDEX "video_frame_embeddings_hnsw_idx" ON "video_frame_embeddings" USING hnsw ("embedding" vector_cosine_ops)';
  END IF;
END $$;
