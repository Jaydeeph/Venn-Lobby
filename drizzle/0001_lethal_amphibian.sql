CREATE TABLE "squad_votes" (
	"session_id" uuid NOT NULL,
	"voter_steam_id" varchar(20) NOT NULL,
	"app_id" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "squad_votes_session_id_voter_steam_id_app_id_pk" PRIMARY KEY("session_id","voter_steam_id","app_id")
);
--> statement-breakpoint
ALTER TABLE "squad_votes" ADD CONSTRAINT "squad_votes_session_id_squad_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."squad_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_squad_votes_session" ON "squad_votes" USING btree ("session_id");