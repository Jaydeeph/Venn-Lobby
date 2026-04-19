# Auth

Custom implementation. Not NextAuth / Auth.js. Steam uses OpenID **2.0**, not
OpenID Connect, so the ecosystem libraries don't help.

## Steam OpenID 2.0 flow

1. User hits `/api/auth/signin` → 307 redirect to `steamcommunity.com/openid/login`
   with `openid.mode=checkid_setup`, `return_to=${APP_URL}/api/auth/callback`,
   `realm=${APP_URL}`, identifier-select for `identity`/`claimed_id`.
2. User signs in on Steam, Steam redirects back to `/api/auth/callback?...`.
3. Callback replays every received param back to Steam with
   `openid.mode=check_authentication` and greps the response for
   `is_valid:true`.
4. SteamID64 is extracted from `openid.claimed_id` via regex
   `/\/openid\/id\/(\d{17})$/`.
5. User is upserted into `users` (steam_id unique), `vl_session` JWT cookie is
   set, user is redirected to `/library`.

Implementation: `src/lib/auth/steam-openid.ts` (buildLoginUrl, verifyCallback,
typed OpenIdError with codes). Callback route:
`src/app/api/auth/callback/route.ts`.

## Sessions

JWT (HS256, jose) in an HttpOnly cookie named `vl_session`. 30-day expiry.
`secure: true` in production. Payload is `{ userId, steamId }`.

Cookie helpers live in `src/lib/auth/session.ts`:
- `setSessionCookie(payload)` — writes cookie. Called only from the callback.
- `clearSessionCookie()` — clears cookie on signout.
- `readSessionCookie()` — returns `SessionPayload | null`.

Note: `cookies()` from `next/headers` is **async in Next 16** — every call is
`await cookies()`. See `src/lib/auth/session.ts:41,52,57`.

## Data Access Layer

`src/lib/auth/dal.ts` follows the pattern recommended by Next 16's own auth
docs. Three exports:

- `getSession()` — `cache()`-memoised per React render, reads cookie.
- `getCurrentUser()` — `cache()`-memoised, returns the DB row for the session
  user or `null`.
- `requireSession()` — throws a typed `AuthError` (status 401, code
  `UNAUTHORIZED`) when there is no session. Route handlers use this.

Usage pattern in route handlers (`src/app/api/library/me/route.ts` is a good
template):

```ts
try {
  const session = await requireSession();
  // ... use session.userId, session.steamId
} catch (err) {
  if (isAuthError(err)) return NextResponse.json(..., { status: err.status });
  // ... other error handling
}
```

## Env

- `APP_URL` — canonical origin used for `return_to` / `realm` and cookie
  domain. Must exactly match what Steam sees. `.env.example` has it.
- `SESSION_SECRET` — 32-byte random base64 for HS256 signing. Generate with
  `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`.

No Steam API key lives on the server. Ever. See `agent_docs/architecture.md`.

## Client-side session

`src/hooks/use-session.ts` wraps `GET /api/auth/session` in a React Query
hook with 60s staleTime. Components read it to branch on signed-in state
(see `src/app/page.tsx` `KeyReadyPanel`).

## What's NOT handled yet

- Session refresh / sliding expiry (cookie is fixed 30d)
- CSRF protection on `/api/auth/signout` (POST form action currently trusts
  same-origin; add CSRF token if we ever add cross-origin writes)
- Signout via Server Action (currently a classic form POST-redirect-GET)
