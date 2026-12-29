CREATE TABLE "map_wishes" (
	"seq" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "map_wishes_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"world_id" text NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"chapter" integer NOT NULL,
	"key" text NOT NULL,
	"picture" text NOT NULL,
	"shape" text NOT NULL,
	"started_at" timestamp with time zone,
	"generation_id" text,
	"kept" boolean DEFAULT false NOT NULL,
	"file" text,
	"columns" integer,
	"rows" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "map_wishes_once" UNIQUE("world_id","user_id","chapter","key"),
	CONSTRAINT "map_wishes_name" UNIQUE("world_id","user_id","name")
);
--> statement-breakpoint
ALTER TABLE "map_wishes" ADD CONSTRAINT "map_wishes_campaign" FOREIGN KEY ("world_id","user_id") REFERENCES "public"."campaigns"("world_id","user_id") ON DELETE cascade ON UPDATE no action;