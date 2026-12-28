CREATE TABLE "player_actions" (
	"seq" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "player_actions_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"world_id" text NOT NULL,
	"user_id" text NOT NULL,
	"action_id" text NOT NULL,
	"author_id" text NOT NULL,
	"author_name" text NOT NULL,
	"from_gm" boolean NOT NULL,
	"creature_id" text NOT NULL,
	"creature_name" text NOT NULL,
	"private" boolean NOT NULL,
	"action" jsonb NOT NULL,
	"fight" text,
	"turn_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "player_actions_once" UNIQUE("world_id","user_id","action_id")
);
--> statement-breakpoint
ALTER TABLE "turns" ADD COLUMN "fight" text;--> statement-breakpoint
ALTER TABLE "turns" ADD COLUMN "continues" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "turns" ADD COLUMN "paused" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "player_actions" ADD CONSTRAINT "player_actions_turn_game" FOREIGN KEY ("turn_id","world_id","user_id") REFERENCES "public"."turns"("id","world_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "player_actions_turn" ON "player_actions" USING btree ("world_id","user_id","turn_id");--> statement-breakpoint
UPDATE "roll_requests" SET "result" = jsonb_build_array("result") WHERE jsonb_typeof("result") = 'object';
