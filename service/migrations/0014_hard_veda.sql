CREATE TABLE "adventure_files" (
	"seq" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "adventure_files_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"adventure" bigint NOT NULL,
	"hash" text NOT NULL,
	"path" text NOT NULL,
	"pages" integer NOT NULL,
	"role" text NOT NULL,
	CONSTRAINT "adventure_files_once" UNIQUE("adventure","hash")
);
--> statement-breakpoint
CREATE TABLE "adventure_sections" (
	"seq" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "adventure_sections_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"file" bigint NOT NULL,
	"number" integer NOT NULL,
	"title" text NOT NULL,
	"above" jsonb NOT NULL,
	"also" jsonb NOT NULL,
	"page" integer NOT NULL,
	"last_page" integer NOT NULL,
	"text" text NOT NULL,
	CONSTRAINT "adventure_sections_once" UNIQUE("file","number")
);
--> statement-breakpoint
CREATE TABLE "adventures" (
	"seq" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "adventures_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"key" text NOT NULL,
	"name" text NOT NULL,
	"imported_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "adventures_once" UNIQUE("key")
);
--> statement-breakpoint
ALTER TABLE "adventure_files" ADD CONSTRAINT "adventure_files_adventure_adventures_seq_fk" FOREIGN KEY ("adventure") REFERENCES "public"."adventures"("seq") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "adventure_sections" ADD CONSTRAINT "adventure_sections_file_adventure_files_seq_fk" FOREIGN KEY ("file") REFERENCES "public"."adventure_files"("seq") ON DELETE cascade ON UPDATE no action;