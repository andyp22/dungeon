CREATE TABLE "map_files" (
	"seq" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "map_files_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"world_id" text NOT NULL,
	"user_id" text NOT NULL,
	"hash" text NOT NULL,
	"file" text NOT NULL,
	CONSTRAINT "map_files_once" UNIQUE("world_id","user_id","hash")
);
--> statement-breakpoint
ALTER TABLE "encounters" ADD COLUMN "map_id" text;