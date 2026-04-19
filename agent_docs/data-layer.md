# Data layer

## Neon + Drizzle

- Driver: `@neondatabase/serverless` HTTP client (not the WebSocket/Pool one).
- ORM: Drizzle 0.45.
- Project: `sparkling-block-15557902` in `aws-eu-west-2` (check
  `list_projects` via the Neon MCP if unsure).
- Client: `src/lib/db/index.ts`.
- Schema: `src/lib/db/schema.ts`.
- Migrations: versioned SQL in `drizzle/`. Generate with `npm run db:generate`
  and apply via the Neon MCP `run_sql_transaction` tool (see below).

### Applying migrations

`npm run db:push` fails non-interactively on Windows (drizzle-kit wants a
TTY). Workflow that works:

1. Change `src/lib/db/schema.ts`
2. `npm run db:generate` — writes a new `drizzle/000N_*.sql` file
3. Apply via the Neon MCP `mcp__Neon__run_sql_transaction` tool, splitting
   the SQL on `--> statement-breakpoint`. Confirm with
   `mcp__Neon__get_database_tables`.

### No transactions

**`neon-http` throws "No transactions support in neon-http driver" if you
call `db.transaction()`.** This bit us in Session 3. Pattern we use instead:

```ts
// Upsert first — user's data is never missing mid-write
await db.insert(userGames).values(rows).onConflictDoUpdate({
  target: [userGames.userId, userGames.appId],
  set: { playtimeForever: sql`EXCLUDED.playtime_forever`, ... },
});

// Then prune rows that are no longer in the fresh set
await db.delete(userGames).where(
  and(eq(userGames.userId, userId), notInArray(userGames.appId, freshAppIds)),
);
```

Examples: `src/app/api/library/me/route.ts:143-176`,
`src/app/api/squad/find-games/route.ts:150-196`.

If we ever need true transactions, switch `src/lib/db/index.ts` to
`drizzle-orm/neon-serverless` + `Pool` (WebSocket-based) — adds a `ws` dep and
changes cold-start behaviour.

## Schema cheatsheet

Defined in `src/lib/db/schema.ts`:

| Table           | Purpose                                                          |
|-----------------|------------------------------------------------------------------|
| users           | One row per Steam user we've seen (auth'd OR looked up for squad). Keyed on serial `id`; `steam_id` is unique. |
| game_metadata   | Shared cache of game name / header image / enrichment fields. PK=appId. `fetched_at` = enrichment-freshness signal (Phase 3). |
| user_games      | Per-user library. Composite PK `(user_id, app_id)`, FK user_id → users.id ON DELETE CASCADE. `fetched_at` drives 15-min library cache. |
| squad_sessions  | Reserved for shareable result links (not yet wired). UUID PK, `text[]` of steam_ids, JSONB results, 30-day TTL default. |

## Steam API wrapper

`src/lib/steam-api.ts` is the ONLY place that talks to Steam.

- `extractApiKey(request)` — pulls the `X-Steam-API-Key` header; throws
  `SteamApiError('MISSING_API_KEY', 401)` if absent. See line 31.
- `callSteamApi<T>(path, key, params)` — generic proxy. Maps HTTP 401/403 to
  `INVALID_API_KEY`, 429 to `RATE_LIMITED`, fetch throws to `NETWORK_ERROR`,
  other non-ok to `API_ERROR`. See line 37.
- Typed convenience wrappers: `getPlayerSummaries`, `getOwnedGames`,
  `getFriendList`, `resolveVanityUrl`.

Error codes come from `SteamApiErrorCode` (line 12). Map to HTTP status in
route handlers with the standard pattern: `MISSING_API_KEY`/`INVALID_API_KEY`
→ 401, `RATE_LIMITED` → 429, else 502.

## Caching strategy

- **User's own library**: 15-min TTL based on `MAX(user_games.fetched_at
  WHERE user_id = ?)`. See `src/app/api/library/me/route.ts:38-48`.
- **Squad fetch**: always refreshes each member's library (no stale data
  for squad matching). Could add a TTL later if rate budget becomes a
  concern.
- **Profile summaries**: fetched on every library/squad call; cheap (one
  batched call per 100 IDs). No separate cache.
- **Game metadata (Store API)**: 7-day TTL in `game_metadata.fetched_at`.
  Orchestrated by `enrichAppIds()` in `src/lib/enrichment.ts`. Called from
  `POST /api/enrich/batch`. The `fetched_at = new Date(0)` sentinel set by
  `/api/library/me` and `/api/squad/find-games` on first sighting is older
  than the TTL, so first visit triggers enrichment automatically.
- **Game tags (SteamSpy)**: 14-day TTL in `game_metadata.steamspy_fetched_at`.
  Orchestrated by `enrichTagsForAppIds()` in `src/lib/enrichment.ts`. Called
  fire-and-forget from `POST /api/enrich/batch` — the endpoint never waits
  for SteamSpy. Populates the `tags` jsonb column (`Array<{name, count}>`).
  Failures are silent (row is skipped; existing tags preserved for retry).

## Rate limits

- **Steam Store API**: 200 requests / 5 minutes, global (shared across all users).
  Implemented as a module-singleton token bucket in `src/lib/rate-limiter.ts`
  (`steamStoreLimiter`). `src/lib/steam-store.ts` calls `.take()` before every
  `fetch`. Refill is smooth (`elapsedMs * rate`), queue is FIFO.
- **SteamSpy**: 1 request / second, global (shared across all users).
  Implemented in `src/lib/rate-limiter.ts` (`steamSpyLimiter`). Used by
  `src/lib/steam-spy.ts` and the pre-seed script. SteamSpy is optional —
  its client returns `null` on any failure rather than throwing, so it
  never blocks an enrichment request.
- **Steam Web API** per-user key: 100K/day — the user's own budget, not ours.
