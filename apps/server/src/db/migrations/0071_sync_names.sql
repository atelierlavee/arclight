ALTER TABLE "media_files" ADD COLUMN "custom_name" text;--> statement-breakpoint
ALTER TABLE "media_files" ADD COLUMN "name_basis" text;--> statement-breakpoint
ALTER TABLE "media_files" ADD COLUMN "rename_error" text;--> statement-breakpoint
ALTER TABLE "scan_jobs" ADD COLUMN "items_renamed" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "scan_jobs" ADD COLUMN "renames_failed" integer DEFAULT 0 NOT NULL;