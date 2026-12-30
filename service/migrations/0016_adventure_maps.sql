CREATE TABLE "adventure_maps" (
	"seq" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "adventure_maps_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"adventure" bigint NOT NULL,
	"hash" text NOT NULL,
	"kind" text NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"grid" double precision,
	"print" text NOT NULL,
	"is_map" boolean NOT NULL,
	"for_players" boolean NOT NULL,
	"grid_drawn" boolean NOT NULL,
	"place" text NOT NULL,
	"description" text NOT NULL,
	CONSTRAINT "adventure_maps_once" UNIQUE("adventure","hash")
);
--> statement-breakpoint
ALTER TABLE "adventure_maps" ADD CONSTRAINT "adventure_maps_adventure_adventures_seq_fk" FOREIGN KEY ("adventure") REFERENCES "public"."adventures"("seq") ON DELETE cascade ON UPDATE no action;