CREATE TABLE "gm_notes" (
	"seq" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "gm_notes_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"world_id" text NOT NULL,
	"user_id" text NOT NULL,
	"turn_id" uuid NOT NULL,
	"text" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "player_messages" (
	"seq" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "player_messages_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"world_id" text NOT NULL,
	"user_id" text NOT NULL,
	"message_id" text NOT NULL,
	"author_id" text NOT NULL,
	"author_name" text NOT NULL,
	"character" text,
	"from_gm" boolean NOT NULL,
	"private" boolean NOT NULL,
	"text" text NOT NULL,
	"turn_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "player_messages_once" UNIQUE("world_id","user_id","message_id")
);
--> statement-breakpoint
CREATE TABLE "token_usage" (
	"seq" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "token_usage_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"world_id" text NOT NULL,
	"user_id" text NOT NULL,
	"turn_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"input_tokens" integer NOT NULL,
	"output_tokens" integer NOT NULL,
	"cache_read_tokens" integer NOT NULL,
	"cache_write_tokens" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tool_calls" (
	"seq" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "tool_calls_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"world_id" text NOT NULL,
	"user_id" text NOT NULL,
	"turn_id" uuid NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"input" jsonb NOT NULL,
	"result" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tool_calls_once" UNIQUE("turn_id","key")
);
--> statement-breakpoint
CREATE TABLE "turns" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"seq" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "turns_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"world_id" text NOT NULL,
	"user_id" text NOT NULL,
	"private_to" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"narration" text,
	"gave_up" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "turns_id_unique" UNIQUE("id"),
	CONSTRAINT "turns_game" UNIQUE("id","world_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "gm_notes" ADD CONSTRAINT "gm_notes_turn_game" FOREIGN KEY ("turn_id","world_id","user_id") REFERENCES "public"."turns"("id","world_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_messages" ADD CONSTRAINT "player_messages_turn_game" FOREIGN KEY ("turn_id","world_id","user_id") REFERENCES "public"."turns"("id","world_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "token_usage" ADD CONSTRAINT "token_usage_turn_game" FOREIGN KEY ("turn_id","world_id","user_id") REFERENCES "public"."turns"("id","world_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tool_calls" ADD CONSTRAINT "tool_calls_turn_game" FOREIGN KEY ("turn_id","world_id","user_id") REFERENCES "public"."turns"("id","world_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "gm_notes_game" ON "gm_notes" USING btree ("world_id","user_id","seq");--> statement-breakpoint
CREATE INDEX "player_messages_turn" ON "player_messages" USING btree ("world_id","user_id","turn_id");--> statement-breakpoint
CREATE INDEX "token_usage_game" ON "token_usage" USING btree ("world_id","user_id","seq");--> statement-breakpoint
CREATE UNIQUE INDEX "turns_one_under_way" ON "turns" USING btree ("world_id","user_id") WHERE "turns"."finished_at" is null;--> statement-breakpoint
CREATE INDEX "turns_history" ON "turns" USING btree ("world_id","user_id","seq");