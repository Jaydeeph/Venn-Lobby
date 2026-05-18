# VennLobby

> Find the games at the Venn-diagram centre of your friend group's libraries.

VennLobby is a web app where Steam users connect their accounts, pick a few friends, and get intelligent multiplayer game recommendations from their shared libraries — weighted by playtime, genre preferences, recency, and multiplayer compatibility. It replaces the "so… what should we play?" conversation with a ranked, shareable shortlist.

There's also a solo **Spin to decide** mode that picks something off your own library when you can't make up your mind.

## Highlights

- **Bring-your-own Steam API key.** Keys live in the browser's `localStorage` and ride along on every request as an `X-Steam-API-Key` header. The server proxies Steam calls but **never** stores, logs, or persists the key — each user spends their own 100K/day Steam budget.
- **Six-component recommendation algorithm.** Genre compatibility, collective playtime, recency, engagement balance, novelty, and a quality floor. Falls through to a discovery list when the multiplayer intersection is too small.
- **Shareable result pages.** `/results/:sessionId` renders a snapshot with OpenGraph tags pointing at the top pick's Steam header, plus per-squad voting.
- **Solo spin-to-decide.** `/spin` reuses the library cache, persists selection in `localStorage`, and runs a uniform-weight wheel once you've picked ≥2 games.

## Tech Stack

- **Next.js 16** (App Router, TypeScript strict)
- **React 19** (async server components, `useActionState`)
- **Tailwind CSS 4**
- **PostgreSQL on Neon** via `@neondatabase/serverless` (HTTP driver)
- **Drizzle ORM 0.45** + `drizzle-kit` migrations
- **Zustand 5** for persisted client state, **TanStack Query 5** for server cache
- **Custom Steam OpenID 2.0 auth** + `jose`-signed JWT session cookie — no NextAuth, because Steam still uses the legacy OpenID 2.0 spec
- **Vitest** for unit tests

## Getting Started

### Prerequisites

- Node.js 20+
- A free [Neon](https://console.neon.tech) PostgreSQL project
- A Steam Web API key (the *end user* needs one — get yours at [steamcommunity.com/dev/apikey](https://steamcommunity.com/dev/apikey))

### Setup

```bash
git clone <your-fork-url> vennlobby
cd vennlobby
npm install
cp .env.example .env.local        # then fill it in (see below)
npm run db:push                   # push the Drizzle schema to Neon
npm run dev                       # http://localhost:3000
```

### Environment variables (`.env.local`)

| Variable         | Purpose                                                                 |
|------------------|-------------------------------------------------------------------------|
| `DATABASE_URL`   | Pooled Neon connection string (`postgresql://…?sslmode=require`)        |
| `SESSION_SECRET` | Random 32-byte base64 string used to sign session JWTs                  |
| `APP_URL`        | Canonical base URL for Steam OpenID return_to / realm (e.g. `http://localhost:3000`) |

> **Do not** add a `STEAM_API_KEY` env var. Steam keys are user-provided and must never live on the server.

### Scripts

| Script              | Description                                            |
|---------------------|--------------------------------------------------------|
| `npm run dev`       | Start the Next.js dev server                           |
| `npm run build`     | Production build                                       |
| `npm run start`     | Run the production build                               |
| `npm run lint`      | ESLint                                                 |
| `npm test`          | Vitest (one-shot)                                      |
| `npm run test:watch`| Vitest in watch mode                                   |
| `npm run db:generate`| Generate a migration SQL file from schema changes     |
| `npm run db:push`   | Push schema to Neon directly (prefer `db:generate` for shared envs) |
| `npm run db:studio` | Browse the Neon DB in Drizzle Studio                   |

## Architecture at a glance

```
src/
├── app/              Next.js App Router (pages + /api route handlers)
│   ├── api/          auth, library, friends, enrich, recommend, sessions, squad, …
│   ├── library/      User's library
│   ├── spin/         Solo spin-to-decide
│   ├── squad/        Friend picker + intersection results
│   └── results/      Shareable session snapshots
├── components/       UI components (GameCard, SpinSelector, SpinTheWheel, …)
├── lib/
│   ├── algorithm/    Profiling, candidates, scoring, discovery, explain
│   ├── db/           Drizzle schema + Neon client
│   ├── steam-api.ts  Server-side Steam proxy (the *only* path to Steam)
│   └── rate-limiter.ts
├── stores/           Zustand stores (api-key, spin-selection)
└── types/            Shared TypeScript types
```

Deeper references live in [`agent_docs/`](./agent_docs):

- [`architecture.md`](./agent_docs/architecture.md) — full file map with one-liners
- [`auth.md`](./agent_docs/auth.md) — Steam OpenID + JWT session flow
- [`data-layer.md`](./agent_docs/data-layer.md) — Neon, Drizzle, and the no-transactions workaround
- [`routes.md`](./agent_docs/routes.md) — page + API route inventory
- [`gotchas.md`](./agent_docs/gotchas.md) — Next 16 / React 19 / Neon / Windows quirks
- [`algorithm.md`](./agent_docs/algorithm.md) — recommendation algorithm details

The full implementation plan is in [`docs/PLAN.md`](./docs/PLAN.md).

## API Key Flow

1. The user pastes their Steam Web API key into `/settings`.
2. The browser stores it under `vennlobby_steam_api_key` in `localStorage` (Zustand persisted store).
3. Every client → server call attaches it as `X-Steam-API-Key`.
4. The server extracts it, uses it for Steam Web API calls, and discards it.
5. Missing / invalid key → `401 { error, code }`.

## Rate limits to respect

- **Steam Web API** (`api.steampowered.com`) — 100K/day per key (user budget).
- **Steam Store API** (`store.steampowered.com`) — 200 / 5 min, **global** server-side token bucket. Always check `game_metadata` cache first.
- **SteamSpy** — 1/sec, optional enrichment, never a blocker.

## Testing

- Unit tests live next to source files as `*.test.ts` and are picked up via `vitest.config.ts` (`include: ['src/**/*.test.ts']`).
- The default Vitest environment is `node`. For DOM-needing tests (e.g. `localStorage`) add `// @vitest-environment jsdom` at the top of the file.
- Never hit live Steam APIs in CI — mock at the `steam-api.ts` boundary.

## Coding conventions

- TypeScript strict mode throughout.
- British English in user-facing strings; American English in code / comments.
- Steam API calls go through `src/lib/steam-api.ts`. No direct `fetch` to Steam elsewhere.
- DB queries go through Drizzle. Raw SQL belongs in `scripts/` or migrations only.
- Error response shape: `{ error: string, code: string }`.
- `cookies()` is async in Next 16 — always `await cookies()`.
- `neon-http` has no transaction support — use upsert-then-prune (see `agent_docs/data-layer.md`).

## Contributing

1. Branch off `main` (`feat/…`, `fix/…`, `chore/…`).
2. Keep commits small and Conventional-Commits-flavoured (e.g. `feat(spin): add SpinSelector grid`).
3. Update the relevant `agent_docs/*.md` whenever you change architecture, routes, or hit a new gotcha.
4. Run `npm test` and `npm run lint` before opening a PR.

## Licence

Unlicensed for now — treat as **All rights reserved** unless a `LICENSE` file is added.
