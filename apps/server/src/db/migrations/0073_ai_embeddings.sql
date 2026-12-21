-- Only with pgvector (see 0072). EXECUTE keeps the vector type out of the
-- block's own text, so a Postgres without it never has to resolve it.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector') THEN
    EXECUTE 'CREATE TABLE "media_item_embeddings" (
      "media_item_id" integer PRIMARY KEY NOT NULL,
      "model" text NOT NULL,
      "source_hash" text NOT NULL,
      "embedding" vector(768) NOT NULL,
      "embedded_at" timestamp DEFAULT now() NOT NULL
    )';
    EXECUTE 'ALTER TABLE "media_item_embeddings" ADD CONSTRAINT "media_item_embeddings_media_item_id_media_items_id_fk" FOREIGN KEY ("media_item_id") REFERENCES "public"."media_items"("id") ON DELETE cascade ON UPDATE no action';
    EXECUTE 'CREATE INDEX "media_item_embeddings_hnsw_idx" ON "media_item_embeddings" USING hnsw ("embedding" vector_cosine_ops)';
  END IF;
END $$;
