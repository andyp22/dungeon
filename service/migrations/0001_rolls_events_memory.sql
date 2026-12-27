CREATE TABLE "events" (
	"seq" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "events_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"world_id" text NOT NULL,
	"user_id" text NOT NULL,
	"turn_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"data" jsonb NOT NULL,
	"secret" jsonb,
	"hidden" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "npcs" (
	"seq" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "npcs_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"world_id" text NOT NULL,
	"user_id" text NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"notes" text,
	"agenda" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "npcs_once" UNIQUE("world_id","user_id","key")
);
--> statement-breakpoint
CREATE TABLE "roll_requests" (
	"seq" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "roll_requests_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"world_id" text NOT NULL,
	"user_id" text NOT NULL,
	"turn_id" uuid NOT NULL,
	"request_id" text NOT NULL,
	"actor_id" text NOT NULL,
	"request" jsonb NOT NULL,
	"asked" jsonb,
	"posted_at" timestamp with time zone,
	"result" jsonb,
	"closed_at" timestamp with time zone,
	CONSTRAINT "roll_requests_once" UNIQUE("world_id","user_id","request_id")
);
--> statement-breakpoint
CREATE TABLE "summaries" (
	"seq" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "summaries_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"world_id" text NOT NULL,
	"user_id" text NOT NULL,
	"audience" text,
	"audience_name" text,
	"text" text NOT NULL,
	"up_to" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "summaries_once" UNIQUE NULLS NOT DISTINCT("world_id","user_id","audience","up_to")
);
--> statement-breakpoint
ALTER TABLE "tool_calls" ALTER COLUMN "result" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "player_messages" ADD COLUMN "recap" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "token_usage" ADD COLUMN "purpose" text DEFAULT 'play' NOT NULL;--> statement-breakpoint
ALTER TABLE "turns" ADD COLUMN "kind" text DEFAULT 'play' NOT NULL;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_turn_game" FOREIGN KEY ("turn_id","world_id","user_id") REFERENCES "public"."turns"("id","world_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roll_requests" ADD CONSTRAINT "roll_requests_turn_game" FOREIGN KEY ("turn_id","world_id","user_id") REFERENCES "public"."turns"("id","world_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "events_turn" ON "events" USING btree ("world_id","user_id","turn_id");