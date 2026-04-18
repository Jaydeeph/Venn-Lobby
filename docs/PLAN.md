# VennLobby — Implementation Plan

> **Architecture**: Option C (Hybrid) — Next.js monorepo, Neon PostgreSQL, DigitalOcean deployment
> **Auth**: Steam OpenID 2.0 via next-auth-steam
> **API Keys**: User-provided, stored in browser localStorage (never touches server)
> **Repo**: Open-source on GitHub
> **Target**: Claude Code sprint-driven development with CLAUDE.md project instructions

---

## Architectural Decisions (Locked)

| Decision | Choice | Rationale |
|----------|--------|-----------|
| Name | VennLobby | Evocative, short, brandable. "The lobby where squads decide." |
| Database | Neon PostgreSQL (free tier) | Shared metadata cache benefits all users. 0.5GB free tier is plenty. |
| Hosting | DigitalOcean (Docker container) | Existing infra familiarity. ~£6/mo droplet. |
| Auth | Steam OpenID 2.0 (next-auth-steam) | Only auth method available to third-party apps. Returns SteamID64. |
| API Keys | User-provided, browser localStorage | Each user brings their own 100K/day rate budget. Zero credential liability. Key never sent to our server. |
| Frontend | Next.js 14+ (App Router, TypeScript, Tailwind) | SSR for shareable links, API routes in one deployment. |
| ORM | Drizzle ORM | Lightweight, TypeScript-native, good migration tooling. |
| State | Zustand + React Query | Client state + server state separation. |
| Open Source | Yes (GitHub) | Portfolio value, community self-hosting option, transparency. |

### API Key Architecture

The user's Steam API key is stored exclusively in `localStorage` and included in requests
to our API routes via a request header (`X-Steam-API-Key`). Our server uses it to proxy
Steam API calls but **never persists it** — it exists only for the duration of the request.

```
Browser (localStorage)                     Server (Next.js API routes)
┌─────────────────────┐                    ┌──────────────────────────┐
│ Steam API Key       │─── X-Steam-API-Key ──▶│ Proxy to Steam API      │
│ (user enters once)  │                    │ (key used, never stored) │
└─────────────────────┘                    └──────────────────────────┘
                                                      │
                                                      ▼
                                           ┌──────────────────────────┐
                                           │ Neon PostgreSQL          │
                                           │ (game_metadata cache)    │
                                           │ (NO API keys stored)     │
                                           └──────────────────────────┘
```

**Why proxy through the server instead of calling Steam directly from the browser?**
- Steam API doesn't set CORS headers — browser-direct calls would fail
- Server-side caching: check `game_metadata` table before hitting Steam, saving the user's rate budget
- Keeps the architecture consistent for future features

**First-time UX flow:**
1. User arrives at VennLobby → landing page explains the app
2. "Get Started" → prompted to enter Steam API key with guided instructions
   - Link to `steamcommunity.com/dev/apikey`
   - Step-by-step screenshots showing how to get the key
   - Key is validated (test call to Steam API) before saving to localStorage
3. "Sign in with Steam" → OpenID flow returns SteamID64
4. Subsequent visits: key is already in localStorage, user is already authenticated

---

## Phase 0: Project Bootstrap (Session 1)

**Goal**: Scaffold the project, configure tooling, write CLAUDE.md, and get a dev environment running.

### Tasks

1. **Initialise Next.js project**
   ```bash
   npx create-next-app@latest vennlobby --typescript --tailwind --eslint --app --src-dir
   ```

2. **Install core dependencies**
   ```bash
   # Backend/API
   npm install @neondatabase/serverless drizzle-orm dotenv
   npm install -D drizzle-kit

   # Auth
   npm install next-auth
   npm install next-auth-steam  # Steam OpenID shim for NextAuth

   # Frontend
   npm install zustand @tanstack/react-query lucide-react
   ```

3. **Create `.env.local` template**
   ```
   # Neon PostgreSQL connection string
   DATABASE_URL=postgresql://user:pass@ep-xxx.eu-west-2.aws.neon.tech/vennlobby?sslmode=require

   # NextAuth
   NEXTAUTH_SECRET=            # Random 32-char string
   NEXTAUTH_URL=http://localhost:3000

   # No Steam API key here — users provide their own via localStorage
   ```

4. **Create Neon project**
   - Create project "vennlobby" in Neon console (eu-west-2 region)
   - Copy connection string to `.env.local`
   - Apply initial schema via Drizzle migrations

5. **Write CLAUDE.md** (see template at end of document)

6. **Create initial database schema** via Drizzle ORM migrations

7. **Verify dev environment boots**: `npm run dev` serves the landing page

### Database Schema

```sql
-- Users table (Steam auth data only — NO API keys)
CREATE TABLE users (
  id SERIAL PRIMARY KEY,
  steam_id VARCHAR(20) UNIQUE NOT NULL,
  display_name VARCHAR(255),
  avatar_url TEXT,
  profile_visibility INTEGER,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  last_login TIMESTAMPTZ DEFAULT NOW()
);

-- Game metadata cache (shared across ALL users — this is the communal value)
CREATE TABLE game_metadata (
  app_id INTEGER PRIMARY KEY,
  name VARCHAR(500) NOT NULL,
  genres JSONB DEFAULT '[]',        -- [{id, description}]
  categories JSONB DEFAULT '[]',    -- [{id, description}] (multiplayer tags)
  tags JSONB DEFAULT '[]',          -- [{name, count}] from SteamSpy
  metacritic_score INTEGER,
  steam_review_percent INTEGER,
  header_image_url TEXT,
  release_date VARCHAR(50),
  is_free BOOLEAN DEFAULT FALSE,
  fetched_at TIMESTAMPTZ DEFAULT NOW(),
  steamspy_fetched_at TIMESTAMPTZ   -- separate TTL for SteamSpy data
);

-- User game libraries (per-user ownership + playtime)
CREATE TABLE user_games (
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  app_id INTEGER NOT NULL,
  playtime_forever INTEGER DEFAULT 0,   -- minutes
  playtime_2weeks INTEGER DEFAULT 0,    -- minutes
  fetched_at TIMESTAMPTZ DEFAULT NOW(),
  PRIMARY KEY (user_id, app_id)
);

-- Squad sessions (for shareable result links)
CREATE TABLE squad_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  steam_ids TEXT[] NOT NULL,           -- array of SteamID64s
  results JSONB,                       -- cached recommendation results
  created_at TIMESTAMPTZ DEFAULT NOW(),
  expires_at TIMESTAMPTZ DEFAULT NOW() + INTERVAL '30 days'
);

-- Indexes
CREATE INDEX idx_game_metadata_fetched ON game_metadata(fetched_at);
CREATE INDEX idx_user_games_app ON user_games(app_id);
CREATE INDEX idx_squad_sessions_expires ON squad_sessions(expires_at);
```

### Deliverables
- [ ] Next.js project scaffolded and running
- [ ] Neon PostgreSQL project created with schema applied
- [ ] CLAUDE.md written and committed
- [ ] `.env.local` configured with Neon connection string
- [ ] Git repo initialised with `.gitignore`
- [ ] GitHub repo created (public)

---

## Phase 1: API Key Onboarding + Steam Auth + Library Fetch (Sessions 2-3)

**Goal**: User can enter their API key, sign in with Steam, and see their game library.

### Tasks

1. **API key onboarding flow**
   - Landing page with app explanation and "Get Started" CTA
   - API key entry modal/page:
     - Clear instructions with link to `steamcommunity.com/dev/apikey`
     - Step-by-step guide (with screenshots) for obtaining a key
     - Input field with "Validate Key" button
     - Validation: test call to `ISteamUser/GetPlayerSummaries` with a known SteamID
     - On success: store in `localStorage` under `vennlobby_steam_api_key`
     - On failure: show error with troubleshooting tips
   - Key management: small settings icon to view/change/remove stored key

2. **API key middleware**
   - All API routes that call Steam extract the key from `X-Steam-API-Key` header
   - If missing: return `401 { error: "Steam API key required", code: "MISSING_API_KEY" }`
   - If invalid (Steam returns 403): return `401 { error: "Invalid API key", code: "INVALID_API_KEY" }`
   - Client-side: React Query wrapper that auto-attaches the header from localStorage

   ```typescript
   // src/lib/steam-api-client.ts (client-side)
   export function getSteamApiKey(): string | null {
     if (typeof window === 'undefined') return null;
     return localStorage.getItem('vennlobby_steam_api_key');
   }

   // src/lib/api-client.ts (client-side fetch wrapper)
   export async function apiFetch(url: string, options?: RequestInit) {
     const apiKey = getSteamApiKey();
     if (!apiKey) throw new Error('No Steam API key configured');
     return fetch(url, {
       ...options,
       headers: {
         ...options?.headers,
         'X-Steam-API-Key': apiKey,
       },
     });
   }
   ```

3. **Steam OpenID 2.0 authentication flow**
   - Configure `next-auth-steam` with NextAuth
   - `GET /api/auth/signin` → redirects to Steam login
   - Callback creates/updates user in Neon `users` table
   - `GET /api/auth/session` → returns current user
   - Sign out clears session (API key remains in localStorage)

4. **Game library fetch endpoint**
   - `GET /api/library/:steamId` — proxies to `IPlayerService/GetOwnedGames/v1`
   - Uses API key from `X-Steam-API-Key` header
   - Checks `user_games` cache first (15-minute TTL)
   - Stores results in `user_games` table
   - Returns game list with playtime data

5. **Library display page** (`/library`)
   - Grid of game cards: icon, name, total playtime, recently played badge
   - Sort by: playtime, name, recently played
   - Search/filter within library
   - Library stats: total games, total hours, most played

6. **Private profile handling**
   - Detect `communityvisibilitystate` from `GetPlayerSummaries`
   - Clear messaging with link to Steam privacy settings
   - Graceful degradation

### Deliverables
- [ ] API key onboarding with validation
- [ ] localStorage persistence and header injection
- [ ] Steam OpenID login/logout working
- [ ] Authenticated user's library displayed
- [ ] User + games stored in Neon
- [ ] Private profile detection with UX messaging

---

## Phase 2: Friend Selection + Multi-Library Fetch (Sessions 4-5)

**Goal**: User can select friends and fetch their libraries.

### Tasks

1. **Friend list endpoint**
   - `GET /api/friends/:steamId` — proxies `ISteamUser/GetFriendList/v1`
   - Enriches with `GetPlayerSummaries/v2` (batch 100 at a time)
   - Uses the requesting user's API key from header
   - Returns: avatar, name, online status, profile visibility, game visibility

2. **Friend selection UI** (`/squad`)
   - Display friend list with avatars and online status
   - Checkbox selection (2-6 friends)
   - Visual indicator for private profiles (greyed out, tooltip)
   - Manual SteamID/URL input field for non-friends
   - "Find Games" button

3. **Multi-library fetch**
   - Fetch selected friends' game libraries in parallel
   - All calls use the authenticated user's API key
   - Store in `user_games` table (temporary entries for non-authenticated users)
   - Progress indicator: "Fetching Player 2 of 5..."
   - Handle mixed visibility: proceed with available data, flag missing players

4. **Privacy-first UX**
   - Clear explanation of what data is accessed
   - Non-authenticated friends' data not persisted beyond session
   - "We only see what Steam's public API shows" messaging

### Deliverables
- [ ] Friend list displayed with selection UI
- [ ] Manual SteamID input working
- [ ] Multi-library parallel fetch with progress
- [ ] Private profile handling with clear UX

---

## Phase 3: Game Metadata Enrichment Pipeline (Sessions 6-7)

**Goal**: Build the shared metadata cache that powers recommendations.

### Tasks

1. **Steam Store API enrichment**
   - `GET /api/enrich/:appId` — fetches from `store.steampowered.com/api/appdetails`
   - **Does NOT require an API key** — Store API is unauthenticated
   - Extracts: genres, categories (multiplayer tags), metacritic, release date
   - Server-side rate limiter: max 200 requests per 5 minutes (global, not per-user)
   - Stores in shared `game_metadata` table with `fetched_at` timestamp
   - 7-day TTL — skip fetch if fresh data exists
   - **This cache benefits ALL users** — the communal value of a hosted app

2. **SteamSpy enrichment (optional layer)**
   - `GET /api/enrich/steamspy/:appId` — fetches from `steamspy.com/api.php`
   - Also unauthenticated — no API key needed
   - Extracts: user tags with vote counts, median playtime, estimated owners
   - 1 request/second rate limit
   - Separate `steamspy_fetched_at` TTL (14 days)
   - Treat as enhancement, not blocker

3. **Batch enrichment strategy**
   - On squad creation: identify all candidate games (intersection of libraries)
   - Check `game_metadata` for cached data
   - Queue uncached games for enrichment
   - **Progressive loading**: return raw intersection immediately, refine scores
     as metadata loads via polling

4. **Pre-seeding script** (one-time background task)
   - `npx tsx scripts/seed-metadata.ts`
   - Fetch metadata for top 500 most-owned multiplayer games
   - Run during off-peak hours to avoid rate limits
   - Ensures high cache hit rates from day one

### Rate Limit Manager

```typescript
// src/lib/rate-limiter.ts
// Token bucket implementation (server-side, in-memory):
// - Steam Store API: 200 tokens, refill 200 every 5 minutes (GLOBAL — shared across all users)
// - SteamSpy: 1 token per second (GLOBAL)
// - Steam Web API: per-user key, 100K daily (user's problem, not ours)
// Queue requests when bucket empty, resolve in FIFO order
```

### Deliverables
- [ ] Store API enrichment with global rate limiting
- [ ] SteamSpy enrichment (optional)
- [ ] Shared game_metadata cache with TTL in Neon
- [ ] Progressive loading pattern
- [ ] Pre-seed script for top games

---

## Phase 4: The Matching Algorithm (Sessions 8-10)

**Goal**: Implement the three-stage recommendation engine.

### Tasks

1. **Stage 1: Library Intersection**
   - Compute `intersection(user1.games, user2.games, ..., userN.games)`
   - Filter to multiplayer-capable games (categories 1, 9, 27, 36, 37, 38, 39, 49)
   - Flag local-only games separately (categories 37, 39)
   - If intersection < 5: generate "Near Miss" list (games ALL-1 users own)
   - Near Miss includes: who's missing it

2. **Stage 2: Preference Profiling**
   ```typescript
   // src/lib/algorithm/preference-profile.ts
   interface PreferenceProfile {
     genreAffinity: Record<string, number>;    // normalised to sum=1.0
     tagAffinity: Record<string, number>;      // normalised
     multiplayerMode: {
       coopPercent: number;
       pvpPercent: number;
       mmoPercent: number;
     };
   }
   ```
   - For each user: iterate their library, compute weighted genre/tag affinity
   - Playtime weight: `log2(1 + playtime_hours)`
   - Recency weight: 2.0 (2 weeks) → 1.5 (3 months) → 1.0 (1 year) → 0.6 (1-3yr) → 0.3 (3+yr) → 0.05 (never played)
   - Completion signal: if playtime > SteamSpy median, boost × 1.3
   - Normalise to sum=1.0

3. **Stage 3: Group Compatibility Scoring**
   ```typescript
   // src/lib/algorithm/group-score.ts
   interface ScoringWeights {
     genreCompatibility: number;     // default 0.30
     collectivePlaytime: number;     // default 0.20
     recencyBonus: number;           // default 0.15
     engagementBalance: number;      // default 0.15
     noveltyFactor: number;          // default 0.10
     qualityFloor: number;           // default 0.10
   }
   ```
   - Implement all 6 scoring components
   - Return sorted list with score breakdown per component
   - Generate human-readable "why" explanation for each game

4. **Edge case handling**
   - Empty intersection → Discovery Mode (genre overlap recommendations)
   - Massive intersection (50+) → Top 10 with pagination
   - F2P games → weight by playtime only, ignore ownership signal
   - Recently released (< 6 months) → boost factor
   - One-user dominance → normalisation in Stage 2 handles this

5. **Algorithm API endpoint**
   - `POST /api/recommend` — accepts array of SteamIDs, returns scored recommendations
   - Request body includes optional weight overrides
   - Response: ranked games, per-game score breakdown, per-user stats, near misses
   - Uses user's API key (from header) only if library data needs refreshing

### Deliverables
- [ ] Library intersection with multiplayer filtering
- [ ] Per-user preference profiling
- [ ] Group scoring with all 6 components
- [ ] "Why this match" text generation
- [ ] Near Miss detection
- [ ] Edge case handling
- [ ] `/api/recommend` endpoint

---

## Phase 5: Results UI + Polish (Sessions 11-14)

**Goal**: Beautiful, functional results page with filtering, sharing, and launch integration.

### Tasks

1. **Results page** (`/results/:sessionId`)
   - Game cards with Steam header artwork (`cdn.akamai.steamstatic.com`)
   - Group Match Score as visual bar (percentage)
   - Per-user playtime shown as avatar bubbles with hours
   - "Why this match" explanation text
   - Multiplayer mode badges (Co-op, PvP, MMO, Local)
   - "Launch Game" button → `steam://run/{appid}`
   - Near Miss section with "Who needs this?"

2. **Filtering & sorting controls**
   - Filter by: multiplayer mode, genre, player count
   - Sort by: match score, playtime, novelty, alphabetical
   - Quick filters: "Unplayed Gems", "Old Favourites"
   - Search within results

3. **Preference sliders**
   - "Prioritise: Familiar ↔ New" — adjusts novelty weight
   - "Prefer: Co-op ↔ Competitive" — adjusts mode filtering
   - Sliders re-score client-side in real-time

4. **Shareable results**
   - Generate unique URL via `squad_sessions` table in Neon
   - No auth required to view shared results
   - Open Graph meta tags for Discord/social link previews

5. **Loading states & error handling**
   - Skeleton loaders during library fetch
   - Progressive score refinement as metadata loads
   - Friendly error states for API failures / invalid API keys
   - Retry logic for transient Steam API errors

6. **Responsive design**
   - Mobile-first layout
   - Touch-friendly friend selection
   - Compact game cards for small screens

### Deliverables
- [ ] Full results page with game cards and scores
- [ ] Filtering, sorting, and search
- [ ] Preference sliders with real-time re-scoring
- [ ] Shareable session links with OG meta
- [ ] Mobile-responsive design
- [ ] Loading states and error handling

---

## Phase 6: Deployment + Post-MVP (Sessions 15+)

**Goal**: Ship it, then iterate.

### Tasks

1. **Dockerise**
   - Multi-stage Dockerfile (build + runtime)
   - `docker-compose.yml` with Next.js only (DB is Neon-hosted)
   - Environment variable management

2. **Deploy to DigitalOcean**
   - Single droplet (~$6/mo) or App Platform
   - Nginx reverse proxy with SSL (Let's Encrypt)
   - GitHub Actions CI/CD pipeline
   - Domain: `vennlobby.gg` or `vennlobby.app`

3. **Monitoring & analytics**
   - Basic request logging
   - Store API rate limit monitoring (global bucket)
   - Error tracking (Sentry free tier)
   - Privacy-respecting analytics (Plausible or Umami)

4. **Post-MVP features** (prioritised backlog)
   - [ ] "Spin the Wheel" random picker from top 10
   - [ ] Group voting on suggestions
   - [ ] Session history (remember past recommendations)
   - [ ] Discord bot integration (`/vennlobby @user1 @user2`)
   - [ ] Discovery Mode for games not yet owned
   - [ ] Steam sale price integration for Near Misses
   - [ ] PWA support for mobile home screen

---

## Session Planning Guide

| Session | Phase | Estimated Time | Dependencies |
|---------|-------|---------------|--------------|
| 1       | 0: Bootstrap | 1-2 hours | Neon account |
| 2-3     | 1: API Key + Auth + Library | 4-5 hours | Phase 0 |
| 4-5     | 2: Friends + Multi-fetch | 3-4 hours | Phase 1 |
| 6-7     | 3: Metadata Pipeline | 3-4 hours | Phase 1 |
| 8-10    | 4: Algorithm | 4-6 hours | Phase 3 |
| 11-14   | 5: Results UI | 6-8 hours | Phase 4 |
| 15+     | 6: Deploy + Iterate | 2-3 hours | Phase 5 |

**Phases 2 and 3 can run in parallel** — friend selection UI doesn't depend on metadata enrichment.

**Total estimated build time**: 23-32 hours of focused Claude Code sessions.
