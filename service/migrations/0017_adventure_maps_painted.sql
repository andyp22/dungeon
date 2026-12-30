ALTER TABLE "adventure_maps" DROP COLUMN "kind";--> statement-breakpoint
ALTER TABLE "adventure_maps" ADD COLUMN "in_pdf" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "adventure_maps" ADD COLUMN "used" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "adventure_maps" ADD COLUMN "grid_x" double precision;--> statement-breakpoint
ALTER TABLE "adventure_maps" ADD COLUMN "grid_y" double precision;--> statement-breakpoint
ALTER TABLE "adventure_maps" ADD COLUMN "feet" double precision;--> statement-breakpoint
ALTER TABLE "adventure_maps" ADD COLUMN "area" jsonb;--> statement-breakpoint
ALTER TABLE "adventure_maps" ADD COLUMN "marks" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "adventure_maps" ADD COLUMN "clean" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "adventure_maps" ADD COLUMN "shown" jsonb;