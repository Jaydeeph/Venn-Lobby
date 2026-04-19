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
│   │   ├── squad/find-games/  Batch library fetch + SQL intersection
│   │   ├── steam/resolve-vanity/  Vanity URL resolver
│   │   └── validate-key/      API key validation stub
│   ├── library/               User's library page
│   ├── squad/                 Friend picker
│   │   └── ready/             Intersection results
│   ├── settings/              API key management
│   ├── page.tsx               Landing
│   ├── layout.tsx             Root layout + Providers
│   └── providers.tsx          React Query + manual Zustand rehydrate
├── components/
│   ├── ApiKeySetup.tsx        Guided key entry
│   ├── GameCard.tsx           Shared across library + intersection grids
│   ├── FriendCard.tsx         Picker row
│   └── ManualSteamIdInput.tsx SteamID64 / profile URL / vanity parser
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
│   ├── enrichment.ts          Orchestrates Store API calls + upserts game_metadata (7d TTL)
│   ├── rate-limiter.ts        Module-singleton token bucket (Store API: 200/5min)
│   ├── steam-api.ts           Server-side Steam proxy, typed errors
│   └── steam-store.ts         Steam Store API client (unauthenticated)
├── stores/
│   └── api-key.ts             Zustand persisted store + useApiKeyHydrated()
└── types/
    └── steam.ts               Shared Steam response types

docs/PLAN.md                   Phased implementation plan
agent_docs/                    Agent-facing operational docs (you are here)
drizzle/                       Versioned migration SQL + snapshots
```

## Progress

Phase 0, 1, 2 complete. Phase 3 Store API enrichment complete (Session 6).
Phase 3 SteamSpy + pre-seed (Session 7) and Phase 4 scoring algorithm next —
see `docs/PLAN.md`.
