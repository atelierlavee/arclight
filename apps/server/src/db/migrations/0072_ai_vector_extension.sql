-- pgvector only where it is installed: Docker's image has it, a Postgres
-- without it must still start the app (ai/vectorStore.ts turns the vector
-- features off there, and creates all this later if pgvector arrives).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'vector') THEN
    CREATE EXTENSION IF NOT EXISTS vector;
  END IF;
END $$;
