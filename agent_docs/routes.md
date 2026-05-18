# Route index

All under `src/app/`. `api/*/route.ts` are handlers; the rest are pages.

## Auth matrix

| Path                              | Method | Needs key? | Needs session? | Notes |
|-----------------------------------|--------|-----------|----------------|-------|
| `/api/auth/signin`                | GET    | —         | —              | 307 to Steam OpenID |
| `/api/auth/callback`              | GET    | —         | —              | Verifies, upserts user, sets `vl_session` cookie, redirects `/library` |
| `/api/auth/signout`               | POST   | —         | —              | Clears cookie, 303 `/` (form POST-redirect-GET) |
| `/api/auth/session`               | GET    | —         | —              | `{ user: {...} \| null }` — used by `useSession()` |
| `/api/validate-key`               | POST   | ✅        | —              | Test-calls `GetPlayerSummaries` with Gabe's SteamID |
| `/api/library/me`                 | GET    | ✅        | ✅             | 15-min cache via `user_games.fetched_at` |
| `/api/friends/me`                 | GET    | ✅        | ✅             | Enriched friend list, online-first sort |
| `/api/steam/resolve-vanity?vanity=X` | GET  | ✅        | —              | Utility; returns `{ steamId }` |
| `/api/recommend`                  | POST   | ✅        | ✅             | Body `{ friendSteamIds: string[] }` (1–5); returns `{ members, recommendations, nearMisses, warnings }`. Reads DB only; call `/api/squad/find-games` first to populate libraries. |
| `/api/sessions`                   | POST   | —         | ✅             | Body `{ friendSteamIds: string[] }` (1–5); returns `{ sessionId, result }`. Persists snapshot in `squad_sessions` (30-day TTL). |
| `/api/sessions/:sessionId/votes`  | GET    | —         | optional       | Returns `{ tallies, myVotes, viewerStatus, squadSize }`. Public — no auth required. 404 on missing/expired. When unauthenticated, `myVotes` is empty and `viewerStatus` is `signed-out`. |
| `/api/sessions/:sessionId/votes`  | POST   | —         | ✅ + squad     | Toggle a vote. Body `{ appId: number, vote: boolean }`. 403 `NOT_IN_SQUAD` if the authenticated user is not in the session's `steamIds` array. Idempotent: `vote: true` is INSERT-ON-CONFLICT-DO-NOTHING; `vote: false` is DELETE. Returns the same shape as GET, post-toggle. |
| `/api/squad/find-games`           | POST   | ✅        | ✅             | Body `{ friendSteamIds: string[] }` (1–5); returns `{ members, intersection, warnings }` |
| `/api/enrich/batch`               | POST   | —         | —              | Body `{ appIds: number[] }` (1–25); returns `{ enriched, cached, failed }`. Unauthenticated — Store API is public. |

## Error envelope

All handlers return `{ error: string, code: string }` on failure. Shared
codes:

- `MISSING_API_KEY`, `INVALID_API_KEY`, `RATE_LIMITED` — from `SteamApiError`
- `UNAUTHORIZED` — from `AuthError` (missing/invalid session)
- `BAD_REQUEST`, `NOT_FOUND`, `UNKNOWN` — per-route
- `TOO_MANY_APP_IDS` — `/api/enrich/batch` body exceeded 25 appIds

HTTP status: 400 for validation, 401 for auth/key, 404 for not-found, 429 for
rate limit, 502 for upstream (Steam) failure, 500 for unknown.

## Pages

| Path              | File                                  | Notes                                                    |
|-------------------|---------------------------------------|----------------------------------------------------------|
| `/`               | `src/app/page.tsx`                    | Landing + `ApiKeySetup` OR `KeyReadyPanel` depending on state |
| `/library`        | `src/app/library/page.tsx`            | React Query on `/api/library/me`. Header CTAs: `Spin to decide →` and `Pick squad →`. State panels extracted to `src/components/LibraryStates.tsx`. |
| `/spin`           | `src/app/spin/page.tsx`               | Solo flow: reuses `['library', 'me']` React Query key for cache hit. Renders `SpinSelector` + `SpinTheWheel weighting="uniform"` once ≥2 selected. Selection persisted in `vennlobby_spin_selection` localStorage; stale appIds pruned via `useEffect` after hydration. Uses `LibraryStates` for skeleton/no-key/private/empty/error. |
| `/squad`          | `src/app/squad/page.tsx`              | Friend picker grid + manual input + fixed action bar |
| `/squad/ready`    | `src/app/squad/ready/page.tsx`        | Reads `?ids=A,B,C`, POSTs `/api/squad/find-games`, renders intersection |
| `/results/:sessionId` | `src/app/results/[sessionId]/page.tsx` | Public snapshot page. Reads `squad_sessions` row via `getSquadSession`. Uses `generateMetadata` for OG / Twitter Card tags pointing at the top recommendation's Steam header. Returns 404 on missing/expired. |
| `/settings`       | `src/app/settings/page.tsx`           | View masked key / replace / remove |

## Client-side helpers

- `apiFetch(url, init)` (`src/lib/api-client.ts:10`) — wraps `fetch` with the
  `X-Steam-API-Key` header. Throws `MissingKeyError` if the store is empty.
- `readJsonOrError<T>(res)` (`src/lib/api-client.ts:23`) — unwraps
  `{ error, code }` into a typed `ApiError` thrown.
- `useSession()` (`src/hooks/use-session.ts:17`) — React Query over
  `/api/auth/session`.
- `useApiKeyStore`, `useApiKeyHydrated` (`src/stores/api-key.ts`) — see
  `agent_docs/gotchas.md` for the hydration dance.
- `useSpinSelectionStore`, `useSpinSelectionHydrated` (`src/stores/spin-selection.ts`)
  — same hydration pattern as `api-key`, plus a custom `PersistStorage` that
  serialises the `selected: Set<number>` as an array (Sets aren't
  JSON-serialisable). All localStorage operations are try/caught for graceful
  degradation under quota errors / private browsing.
- `applySearch` / `applyChips` / `applySort` (`src/lib/spin-filters.ts`) —
  pure helpers for the `/spin` UI. Composed in one `useMemo` on each render
  of `SpinSelector`.
