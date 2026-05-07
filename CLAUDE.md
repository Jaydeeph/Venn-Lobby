@AGENTS.md

# VennLobby

## Project Overview

A web app where Steam users connect their accounts, select friends, and get
intelligent game recommendations from shared libraries — weighted by playtime,
genre preferences, recency, and multiplayer compatibility. Eliminates the
"so what should we play?" conversation by finding the Venn diagram centre of
a friend group's gaming preferences.

## Tech Stack (installed versions)

- **Next.js 16.2.4** (App Router, TypeScript strict) — note: Next 16 renames
  middleware to **Proxy** (`proxy.ts`) and `cookies()` is async (`await cookies()`)
- **React 19.2** — use `useActionState`, async server components
- **Tailwind 4** (`@tailwindcss/postcss`)
- **PostgreSQL via Neon** (`@neondatabase/serverless` HTTP driver)
- **Drizzle ORM 0.45** with **drizzle-kit 0.31** for migrations
- **Zustand 5** (client state), **@tanstack/react-query 5** (server state)
- **lucide-react** (icons)
- **Auth**: custom Steam OpenID 2.0 + `jose`-signed JWT session cookie. No NextAuth / Auth.js — Steam uses the older OpenID 2.0 spec that OIDC libraries don't support. See `agent_docs/auth.md`.

## Key Architecture Decision: User-Provided API Keys

Users provide their own Steam Web API key. It lives in browser `localStorage`
and is sent to our API routes via the `X-Steam-API-Key` header. The server
uses it to proxy Steam API calls but **NEVER persists it**.

Consequences:
- Each user gets their own 100K/day Steam rate budget
- Server stores zero credentials → zero credential-liability risk
- The shared `game_metadata` cache in Neon benefits everyone, because Steam
  Store API and SteamSpy don't require API keys

## Project Structure

```
src/
├── app/                    # Next.js App Router
│   ├── api/                # Route Handlers
│   │   ├── auth/           # Steam OpenID
│   │   ├── enrich/         # Metadata enrichment (no API key)
│   │   ├── friends/        # Friend list endpoints
│   │   ├── library/        # Game library endpoints
│   │   ├── recommend/      # Recommendation algorithm
│   │   ├── sessions/       # Shareable session persistence + group voting
│   │   ├── squad/          # Squad selection and game finding
│   │   ├── steam/          # Steam utility endpoints
│   │   └── validate-key/   # API key validation
│   ├── library/            # Library view page
│   ├── results/            # Shareable results pages (/results/:sessionId)
│   ├── settings/           # API key management
│   ├── spin/               # Solo spin-to-decide page
│   └── squad/              # Friend selection page
├── lib/
│   ├── steam-api.ts        # Server-side Steam API proxy
│   ├── api-client.ts       # Client fetch wrapper (attaches API key header)
│   ├── rate-limiter.ts     # Token bucket (server-side, GLOBAL)
│   ├── spin-filters.ts     # Filter/sort helpers for solo spin
│   ├── db/
│   │   ├── schema.ts       # Drizzle schema
│   │   └── index.ts        # Neon client
│   └── algorithm/
│       ├── aggregate-profile.ts
│       ├── candidates.ts
│       ├── discovery.ts
│       ├── explain.ts
│       ├── group-score.ts
│       ├── multiplayer.ts
│       ├── preference-profile.ts
│       ├── recency.ts
│       ├── recommend.ts
│       └── types.ts
├── components/
│   ├── ApiKeySetup.tsx
│   ├── FriendCard.tsx
│   ├── GameCard.tsx
│   ├── LibraryStates.tsx
│   ├── ManualSteamIdInput.tsx
│   ├── SelectableGameCard.tsx
│   ├── SpinSelector.tsx
│   ├── SpinTheWheel.tsx
│   ├── SquadResults.tsx
│   └── VoteButton.tsx
├── stores/
│   ├── api-key.ts          # Zustand store wrapping localStorage
│   └── spin-selection.ts
└── types/
    └── steam.ts            # Shared TypeScript interfaces
```

## Coding Conventions

- TypeScript strict mode throughout
- British English in user-facing strings; American English in code/comments
- Prefer async/await over `.then()` chains
- All Steam API calls go through `src/lib/steam-api.ts` — never call directly
- All database queries go through Drizzle — no raw SQL in route handlers
  (exceptions live in `scripts/` or Drizzle migrations)
- Error response shape: `{ error: string, code: string }`
- Environment variables accessed via a typed config module
- In Next 16, remember: `const cookieStore = await cookies()` — it's async
- Use Route Handlers (`src/app/api/**/route.ts`) not Pages API routes

## API Key Flow

1. Client reads key from `localStorage` (`vennlobby_steam_api_key`)
2. Client attaches it as `X-Steam-API-Key` header on every API call
3. Server extracts the key from the header and uses it for Steam API calls
4. Server NEVER stores, logs, or persists the key
5. Missing/invalid key → 401 with `{ error, code }`

## API Route Auth Matrix

| Route                | Needs API Key? | Needs Auth Session? | Notes                          |
|----------------------|---------------|---------------------|--------------------------------|
| /api/auth/*          | No            | No                  | Steam OpenID flow              |
| /api/library/:id     | Yes           | Yes                 | Fetches game library           |
| /api/friends/:id     | Yes           | Yes                 | Fetches friend list            |
| /api/enrich/:appId   | No            | No                  | Store API is unauthenticated   |
| /api/recommend       | No            | Yes                 | Reads DB only; call /api/squad/find-games first |
| /api/sessions        | No            | Yes                 | Persists shareable snapshot (public view is the `/results/:sessionId` page, not an API route) |
| /api/sessions/:id/votes (GET)  | No  | No (optional)       | Public tallies; viewerStatus = 'signed-out' when no cookie |
| /api/sessions/:id/votes (POST) | No  | Yes + squad member  | Toggle vote; 403 if not in squad.steamIds                  |

## Algorithm Reference

Three stages:

1. **Intersection** — games owned by all selected users, filtered to
   multiplayer-capable categories (1, 9, 27, 36, 37, 38, 39, 49)
2. **Profiling** — per-user preference vectors (genre affinity, tag affinity,
   mode preference), weighted by log2(1+playtime_hours) × recency factor
3. **Scoring** — weight the candidates with 6 components:
   - Genre Compatibility (0.35)
   - Collective Playtime Signal (0.15)
   - Recency Bonus (0.10)
   - Engagement Balance (0.10)
   - Novelty Factor (0.20)
   - Quality Floor (0.10)

Full details in `docs/PLAN.md` Phase 4.

### Discovery Mode

When `candidates.length < 10` (multiplayer-filtered intersection), an
additional "Games to try together" list is computed: aggregate squad
preference profile (mean + renormalise) is scored against multiplayer
games in the broader `game_metadata` cache that nobody in the squad owns.
Simplified weights: 0.7 genre/tag fit + 0.3 quality floor. Top 6 returned
in `response.discovery`. Full details in `agent_docs/algorithm.md`.

## Rate Limiting

- **Steam Web API** (`api.steampowered.com`): 100K/day per API key — the user's
  budget, not ours
- **Steam Store API** (`store.steampowered.com`): 200 per 5 minutes — GLOBAL
  server-side bucket, shared across all users. Always check `game_metadata`
  cache first
- **SteamSpy**: 1 per second — GLOBAL server-side bucket
- NEVER fall back to uncached Store API calls when the bucket is empty; queue

## Common Tasks

```bash
# Development server
npm run dev

# Generate migration SQL from schema changes
npm run db:generate

# Push schema to Neon (interactive — prefer db:generate + migration file)
npm run db:push

# Open Drizzle Studio (browse Neon DB in browser)
npm run db:studio

# Pre-seed game metadata cache (post-MVP script)
npx tsx scripts/seed-metadata.ts
```

## Testing

- Test the algorithm with mock data before integrating live Steam data
- Put unit tests co-located with source files as `*.test.ts` (vitest picks them up from `include: ['src/**/*.test.ts']`)
- Mock Steam API responses — never hit live API in CI
- Cover API-key validation edge cases (missing, invalid, expired)

## Important Constraints

- Steam Store API: max 200 requests / 5 minutes — ALWAYS check cache first
- SteamSpy: 1/sec, unreliable — optional enrichment only, never a blocker
- **NEVER** store, log, or persist user API keys on the server
- **NEVER** expose API keys in server logs or error messages (beware accidental
  `console.log(request)` style leaks)
- F2P games: weight by playtime only, ignore the ownership signal
- Steam OpenID doesn't provide email — session is SteamID64 + profile only
- **`neon-http` driver has no transaction support** — calling
  `db.transaction()` throws at runtime. Use upsert-then-prune (see
  `agent_docs/data-layer.md` and `agent_docs/gotchas.md`).
- **`cookies()` is async in Next 16** — always `await cookies()`.
- **React 19 ESLint flags `setState` in effects**. For external-store
  hydration use `useSyncExternalStore` (see `agent_docs/gotchas.md`).

## Open Decisions

- **Deployment**: DigitalOcean droplet with Docker, or App Platform. Revisit in Phase 6.

## Where Things Live

- **Plan**: `docs/PLAN.md` — the full phase-by-phase implementation plan
- **Agent docs**: `agent_docs/` — operational references for future sessions
  (architecture, auth, data-layer, gotchas, routes). Read before touching
  unfamiliar areas.
- **Schema**: `src/lib/db/schema.ts` + migrations in `drizzle/`
- **Env template**: `.env.example` (committed); real values in `.env.local` (gitignored)
