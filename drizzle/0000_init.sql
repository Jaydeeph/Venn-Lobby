CREATE TABLE "game_metadata" (
	"app_id" integer PRIMARY KEY NOT NULL,
	"name" varchar(500) NOT NULL,
	"genres" jsonb DEFAULT '[]'::jsonb,
	"categories" jsonb DEFAULT '[]'::jsonb,
	"tags" jsonb DEFAULT '[]'::jsonb,
	"metacritic_score" integer,
	"steam_review_percent" integer,
	"header_image_url" text,
	"release_date" varchar(50),
	"is_free" boolean DEFAULT false NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	"steamspy_fetched_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "squad_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"steam_ids" text[] NOT NULL,
	"results" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone DEFAULT NOW() + INTERVAL '30 days' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_games" (
	"user_id" integer NOT NULL,
	"app_id" integer NOT NULL,
	"playtime_forever" integer DEFAULT 0 NOT NULL,
	"playtime_2weeks" integer DEFAULT 0 NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_games_user_id_app_id_pk" PRIMARY KEY("user_id","app_id")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" serial PRIMARY KEY NOT NULL,
	"steam_id" varchar(20) NOT NULL,
	"display_name" varchar(255),
	"avatar_url" text,
	"profile_visibility" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_login" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_steam_id_unique" UNIQUE("steam_id")
);
--> statement-breakpoint
ALTER TABLE "user_games" ADD CONSTRAINT "user_games_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_game_metadata_fetched" ON "game_metadata" USING btree ("fetched_at");--> statement-breakpoint
CREATE INDEX "idx_squad_sessions_expires" ON "squad_sessions" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "idx_user_games_app" ON "user_games" USING btree ("app_id");