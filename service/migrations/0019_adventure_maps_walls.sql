ALTER TABLE "adventure_maps" ADD COLUMN "floor_plan" jsonb;--> statement-breakpoint
ALTER TABLE "map_files" ADD COLUMN "book_map" text;--> statement-breakpoint
ALTER TABLE "map_files" ADD COLUMN "known" jsonb;