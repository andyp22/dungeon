ALTER TABLE "campaigns" ADD COLUMN "opening_due" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "chapters" ADD COLUMN "ending" text;--> statement-breakpoint
ALTER TABLE "clues" ADD COLUMN "found" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "turns" ADD COLUMN "opening" boolean DEFAULT false NOT NULL;