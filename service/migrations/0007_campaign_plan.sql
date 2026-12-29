CREATE TABLE "chapters" (
	"seq" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "chapters_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"world_id" text NOT NULL,
	"user_id" text NOT NULL,
	"number" integer NOT NULL,
	"title" text NOT NULL,
	"purpose" text NOT NULL,
	"place" text NOT NULL,
	"leads_to_goal" text NOT NULL,
	"detail" jsonb,
	CONSTRAINT "chapters_once" UNIQUE("world_id","user_id","number")
);
--> statement-breakpoint
CREATE TABLE "clues" (
	"seq" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "clues_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"world_id" text NOT NULL,
	"user_id" text NOT NULL,
	"chapter" integer NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"to_goal" boolean NOT NULL,
	"conclusion" text NOT NULL,
	"place" text NOT NULL,
	"clue" text NOT NULL,
	CONSTRAINT "clues_once" UNIQUE("world_id","user_id","key")
);
--> statement-breakpoint
CREATE TABLE "encounters" (
	"seq" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "encounters_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"world_id" text NOT NULL,
	"user_id" text NOT NULL,
	"chapter" integer NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"monsters" jsonb NOT NULL,
	"ground" text NOT NULL,
	"want" text NOT NULL,
	"give_up" text NOT NULL,
	"map" text NOT NULL,
	"rating" text NOT NULL,
	"adjusted_xp" double precision NOT NULL,
	CONSTRAINT "encounters_once" UNIQUE("world_id","user_id","chapter","key")
);
--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "goal" jsonb;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "outline" jsonb;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "draft" jsonb;--> statement-breakpoint
ALTER TABLE "chapters" ADD CONSTRAINT "chapters_campaign" FOREIGN KEY ("world_id","user_id") REFERENCES "public"."campaigns"("world_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clues" ADD CONSTRAINT "clues_campaign" FOREIGN KEY ("world_id","user_id") REFERENCES "public"."campaigns"("world_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "encounters" ADD CONSTRAINT "encounters_campaign" FOREIGN KEY ("world_id","user_id") REFERENCES "public"."campaigns"("world_id","user_id") ON DELETE cascade ON UPDATE no action;