DROP INDEX "profiles_user_name_lower_idx";--> statement-breakpoint
ALTER TABLE "profiles" ADD COLUMN "is_decoy" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "decoy_password_hash" text;--> statement-breakpoint
CREATE UNIQUE INDEX "profiles_one_decoy_idx" ON "profiles" USING btree ("user_id") WHERE "profiles"."is_decoy";--> statement-breakpoint
CREATE UNIQUE INDEX "profiles_user_name_lower_idx" ON "profiles" USING btree ("user_id",lower("name")) WHERE not "profiles"."is_decoy";