import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import type { RecommendResponse } from '@/lib/algorithm/recommend';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  steamId: varchar('steam_id', { length: 20 }).notNull().unique(),
  displayName: varchar('display_name', { length: 255 }),
  avatarUrl: text('avatar_url'),
  profileVisibility: integer('profile_visibility'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  lastLogin: timestamp('last_login', { withTimezone: true }).defaultNow().notNull(),
});

export const gameMetadata = pgTable(
  'game_metadata',
  {
    appId: integer('app_id').primaryKey(),
    name: varchar('name', { length: 500 }).notNull(),
    genres: jsonb('genres').$type<Array<{ id: string; description: string }>>().default([]),
    categories: jsonb('categories').$type<Array<{ id: number; description: string }>>().default([]),
    tags: jsonb('tags').$type<Array<{ name: string; count: number }>>().default([]),
    metacriticScore: integer('metacritic_score'),
    steamReviewPercent: integer('steam_review_percent'),
    headerImageUrl: text('header_image_url'),
    releaseDate: varchar('release_date', { length: 50 }),
    isFree: boolean('is_free').default(false).notNull(),
    fetchedAt: timestamp('fetched_at', { withTimezone: true }).defaultNow().notNull(),
    steamspyFetchedAt: timestamp('steamspy_fetched_at', { withTimezone: true }),
  },
  (table) => [index('idx_game_metadata_fetched').on(table.fetchedAt)],
);

export const userGames = pgTable(
  'user_games',
  {
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    appId: integer('app_id').notNull(),
    playtimeForever: integer('playtime_forever').default(0).notNull(),
    playtime2Weeks: integer('playtime_2weeks').default(0).notNull(),
    fetchedAt: timestamp('fetched_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.appId] }),
    index('idx_user_games_app').on(table.appId),
  ],
);

export const squadSessions = pgTable(
  'squad_sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    steamIds: text('steam_ids').array().notNull(),
    results: jsonb('results').$type<RecommendResponse>(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true })
      .default(sql`NOW() + INTERVAL '30 days'`)
      .notNull(),
  },
  (table) => [index('idx_squad_sessions_expires').on(table.expiresAt)],
);

export const squadVotes = pgTable(
  'squad_votes',
  {
    sessionId: uuid('session_id')
      .notNull()
      .references(() => squadSessions.id, { onDelete: 'cascade' }),
    voterSteamId: varchar('voter_steam_id', { length: 20 }).notNull(),
    appId: integer('app_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.sessionId, table.voterSteamId, table.appId] }),
    index('idx_squad_votes_session').on(table.sessionId),
  ],
);

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type GameMetadata = typeof gameMetadata.$inferSelect;
export type UserGame = typeof userGames.$inferSelect;
export type SquadSession = typeof squadSessions.$inferSelect;
export type SquadVote = typeof squadVotes.$inferSelect;
export type NewSquadVote = typeof squadVotes.$inferInsert;
