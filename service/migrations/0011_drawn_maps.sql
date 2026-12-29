CREATE TABLE "drawn_maps" (
	"seq" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "drawn_maps_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"world_id" text NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"spec" jsonb NOT NULL,
	"seed" text NOT NULL,
	"layout" jsonb NOT NULL,
	"generator" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "drawn_maps_name" UNIQUE("world_id","user_id","name")
);
