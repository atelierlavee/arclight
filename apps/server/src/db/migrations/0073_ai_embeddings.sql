CREATE TABLE "media_item_embeddings" (
	"media_item_id" integer PRIMARY KEY NOT NULL,
	"model" text NOT NULL,
	"source_hash" text NOT NULL,
	"embedding" vector(768) NOT NULL,
	"embedded_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "media_item_embeddings" ADD CONSTRAINT "media_item_embeddings_media_item_id_media_items_id_fk" FOREIGN KEY ("media_item_id") REFERENCES "public"."media_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "media_item_embeddings_hnsw_idx" ON "media_item_embeddings" USING hnsw ("embedding" vector_cosine_ops);