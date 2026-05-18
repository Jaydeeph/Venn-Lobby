# Architecture

## What VennLobby is

A Next.js 16 web app that finds games a squad of Steam friends all own, with
intelligent recommendation scoring coming in Phase 4.

## Canonical plan

`docs/PLAN.md` is the source of truth for phased scope and decisions.
`CLAUDE.md` in the repo root has the agent-facing version of the same info plus
coding conventions.

## Data flow

```
Browser (localStorage)                  Next.js server (route handlers)           Neon PostgreSQL
┌────────────────────┐                  ┌───────────────────────────┐              ┌───────────────┐
│ Steam API key      │─ X-Steam-API-Key ─▶│ extractApiKey(request)   │              │ users         │
│ (Zustand-persisted)│                  │ callSteamApi<T>(path, key)│──── Steam ───▶│ user_games    │
└────────────────────┘                  │ Drizzle db client          │◀─── upsert ──│ game_metadata │
                                        │ jose-signed vl_session     │              │ squad_sessions│
                                        └───────────────────────────┘              └───────────────┘
                                                    ▲
                                                    │
                                        ┌───────────────────────────┐
                                        │ HttpOnly cookie (JWT)     │
                                        │ set on Steam OpenID       │
                                        │ callback                  │
                                        └───────────────────────────┘
```

## Key architectural decisions

See `docs/PLAN.md` for full rationale. Short version:

- **User-provided API keys**: each user brings their own Steam Web API key,
  stored only in their browser's localStorage. Server never persists it.
- **Custom Steam OpenID 2.0** (not NextAuth): Steam uses the older OpenID 2.0
  spec which most modern auth libraries don't support; ~80 lines of custom
  code in `src/lib/auth/steam-openid.ts` verifies callbacks directly.
- **Neon HTTP driver** (`drizzle-orm/neon-http`): serverless-friendly, but
  **no transaction support** — see `agent_docs/gotchas.md`.
- **App Router only** (Next.js 16.2), server + route handlers in one
  deployment. No Pages router code.

## Directory map

```
src/
├── app/                       Next.js App Router
│   ├── api/
│   │   ├── auth/              Steam OpenID flow (signin, callback, signout, session)
│   │   ├── enrich/batch/      Store API enrichment endpoint (POST, unauthenticated)
│   │   ├── friends/me/        Enriched friend list
│   │   ├── library/me/        User's own game library (cached 15 min)
│   │   ├── recommend/         Ranked squad recommendations endpoint
│   │   ├── sessions/          Shareable squad snapshot persistence
│   │   ├── squad/find-games/  Batch library fetch + SQL intersection
│   │   ├── steam/resolve-vanity/  Vanity URL resolver
│   │   └── validate-key/      API key validation stub
│   ├── library/               User's library page
│   ├── results/[sessionId]/   Public shareable snapshot page
│   ├── spin/                  Solo spin-to-decide page (single-user, no squad)
│   ├── squad/                 Friend picker
│   │   └── ready/             Intersection results
│   ├── settings/              API key management
│   ├── page.tsx               Landing
│   ├── layout.tsx             Root layout + Providers
│   └── providers.tsx          React Query + manual Zustand rehydrate
├── components/
│   ├── ApiKeySetup.tsx        Guided key entry
│   ├── FriendCard.tsx         Picker row
│   ├── GameCard.tsx           Shared across library + intersection grids
│   ├── LibraryStates.tsx      Reusable state panels (skeleton, no-key, private, empty, error) extracted from /library and reused by /spin
│   ├── ManualSteamIdInput.tsx SteamID64 / profile URL / vanity parser
│   ├── SelectableGameCard.tsx Click-to-toggle library card with sky-500 selected state + Check badge; mirrors GameCard visuals
│   ├── SpinSelector.tsx       Search + filter chips (recent/multiplayer/free) + sort + grid + sticky bottom action bar (Select all visible / Clear / Spin)
│   └── SpinTheWheel.tsx       Client-side reel. `weighting` prop: `'match'` (default — weight = matchPercent, used by /squad/ready) or `'uniform'` (used by /spin). Uses `src/lib/weighted-pick.ts`. Pure visual polish — no backend, no persistence; resets on filter/data change. Not wired into /results/:sessionId.
├── hooks/
│   └── use-session.ts         React Query wrapper for /api/auth/session
├── lib/
│   ├── api-client.ts          apiFetch() — client-side fetch wrapper
│   ├── auth/
│   │   ├── dal.ts             getSession, getCurrentUser (React cache()), requireSession
│   │   ├── session.ts         jose JWT read/write via next/headers cookies()
│   │   └── steam-openid.ts    buildLoginUrl, verifyCallback
│   ├── db/
│   │   ├── index.ts           Neon HTTP Drizzle client
│   │   └── schema.ts          Tables, FK, indexes
│   ├── enrichment.ts          Orchestrates Store + SteamSpy enrichment
│   ├── rate-limiter.ts        Module-singleton token buckets (Store 200/5min, SteamSpy 1/sec)
│   ├── recommend-service.ts   DB-fetch + buildRecommendation orchestration (used by /api/recommend + /api/sessions)
│   ├── sessions.ts            getSquadSession helper for shareable results
│   ├── spin-filters.ts        Pure client-side helpers for /spin: applySearch, applyChips, applySort. Re-exports MULTIPLAYER_CATEGORY_IDS via the multiplayer chip.
│   ├── squad-filters.ts       Pure client-side recommendation filter + sort helpers
│   ├── steam-api.ts           Server-side Steam proxy, typed errors
│   ├── steam-spy.ts           SteamSpy API client (optional, null on failure)
│   ├── steam-store.ts         Steam Store API client (unauthenticated)
│   └── algorithm/
│       ├── candidates.ts      Intersection filter + near-miss detection
│       ├── explain.ts         "Why this match" prose generator
│       ├── group-score.ts     Six-component group match score
│       ├── multiplayer.ts     Category/tag classification
│       ├── preference-profile.ts   Per-user genre/tag/mode affinity
│       ├── recency.ts         Recency weight (2.0 / 1.0 / 0.05)
│       ├── recommend.ts       Orchestrator: profiles → candidates → score → serialise
│       └── types.ts           Shared algorithm types
├── stores/
│   ├── api-key.ts             Zustand persisted store + useApiKeyHydrated()
│   └── spin-selection.ts      Zustand persisted store of selected appIds (Set<number>) + useSpinSelectionHydrated(). Custom PersistStorage serialises Set as array. Storage key: `vennlobby_spin_selection`.
└── types/
    └── steam.ts               Shared Steam response types

docs/PLAN.md                   Phased implementation plan
agent_docs/                    Agent-facing operational docs (you are here)
drizzle/                       Versioned migration SQL + snapshots
scripts/                       One-off operational scripts
└── seed-metadata.ts           Warm game_metadata cache with ~250 top games
```

## Discovery Mode

**Discovery Mode** is a fallback that activates when the squad's intersection
has fewer than 10 multiplayer candidates. The recommend-service fetches the
full `game_metadata` cache (minus owned appIds) and `buildRecommendation`
scores them against an aggregate squad profile — see `agent_docs/algorithm.md`
for the formulas. The output is shipped in `RecommendResponse.discovery` and
rendered as a "Games to try together" section on both `/squad/ready` and
`/results/:sessionId`. The `squad_sessions.results` JSONB column is already
typed as `$type<RecommendResponse>()` so the new field is persisted without
schema work; UI code defensively guards `result.discovery ?? []` for
pre-Discovery sessions.

## Progress

Phase 0, 1, 2 complete. Phase 3 complete (Sessions 6-7). Phase 4 complete
(Sessions 8-9). Phase 5 in progress: shareable `/results/:sessionId` page
+ `POST /api/sessions` persistence (Session 10). Filter/sort, preference
sliders, and responsive polish next — see `docs/PLAN.md`.
