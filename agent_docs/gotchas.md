# Gotchas

Lessons from shipping Phases 0-2. Read before writing code that touches any
of these areas.

## Next.js 16 / React 19

- **`cookies()` is async**. `const c = await cookies()` everywhere. Calling it
  synchronously throws.
- **Middleware was renamed to Proxy**. File is `proxy.ts` at the src root,
  not `middleware.ts`. We don't use it yet — auth checks live in route
  handlers via `requireSession()`.
- **`searchParams` in server page components is a Promise**. See
  `src/app/squad/ready/page.tsx` history — pattern is
  `const { ids } = await searchParams;`.
- **Route handlers are Node runtime by default** — no explicit `runtime =
  'nodejs'` needed. If we ever need Edge, be aware that the Neon HTTP driver
  works on Edge but Drizzle's `server-only` guards and some query features
  may differ.
- **`AGENTS.md` at repo root** is auto-included in assistant context via
  `CLAUDE.md`'s `@AGENTS.md` directive. It's a short warning that Next 16
  has breaking changes from older training data — do not remove it.

## React hooks / ESLint

- **`react-hooks/set-state-in-effect` is strict in React 19**. Writing
  `useEffect(() => setFoo(true), [])` triggers the rule. For client-only
  state derived from external stores (like "is Zustand rehydrated yet?"),
  use `useSyncExternalStore` instead. Example: `src/stores/api-key.ts:33`.
- **Calls into external-store functions inside effects are OK** (e.g.
  `useApiKeyStore.persist.rehydrate()` in `src/app/providers.tsx`). The rule
  only flags React setState setters.
- **Derive state during render, not in effects**, to sync local state with
  props. If you really can't, use a React key to remount. Spare your effects
  for actual side effects.

## Hydration

- **Zustand persist with localStorage**: set `skipHydration: true` on the
  store and trigger `persist.rehydrate()` once in `Providers`. Gate
  apikey-dependent UI on `useApiKeyHydrated()` (a `useSyncExternalStore` hook
  around `onFinishHydration`). This avoids the "initial client read has
  localStorage but server renders null" mismatch. See
  `src/stores/api-key.ts:19-42` and `src/app/providers.tsx`.
- **Dark Reader and other browser extensions** mutate the DOM before React
  hydrates (they inject `data-darkreader-*` on `<html>` and `<svg>`s). We
  add `suppressHydrationWarning` on `<html>` in `src/app/layout.tsx`. This
  only silences attribute mismatches on that single element — warnings still
  fire on children. Those are cosmetic, dev-only, and don't appear in
  production for users without the extension. Don't chase them.

## Drizzle / Neon

- **`neon-http` has no `db.transaction()`**. Use upsert-then-prune. See
  `agent_docs/data-layer.md` for the pattern.
- **Composite primary keys in `onConflictDoUpdate` need an array**:
  `target: [userGames.userId, userGames.appId]`.
- **`EXCLUDED` references** must use `sql\`EXCLUDED.column_name\`` (Postgres
  syntax). Drizzle won't type-check the column name.

## `create-next-app` on Windows

- **npm package names can't contain capitals**. `create-next-app .` in a
  directory named `VennLobby` fails. Workaround: scaffold into a lowercase
  subdir, then move everything (including `.git`) up with
  `shopt -s dotglob && mv -- * ../` and rmdir.
- **Line endings**: repo writes LF, Windows git converts to CRLF on
  checkout. The warnings on `git add` are cosmetic.

## Steam API surface

- **GetOwnedGames response shapes**:
  - Public library with games: `response.games` is an array.
  - Public library, zero games: `response.games` is `[]`.
  - **Private library**: `response.games` is `undefined`. Don't conflate
    with empty — this is the only private-library signal.
- **GetPlayerSummaries** accepts up to 100 comma-separated SteamIDs per
  call. Batch if a user has >100 friends (`src/app/api/friends/me/route.ts`
  does this).
- **ResolveVanityURL** returns `response.success = 1` on hit, `42` on
  "No match". Always check both `success` and presence of `steamid`.
- **Avatar CDN hostnames** we've seen: `avatars.steamstatic.com`,
  `cdn.akamai.steamstatic.com`, `community.cloudflare.steamstatic.com`.
  All whitelisted in `next.config.ts` for `next/image`.

## UX

- **Steam redirects are slow** — 1-2s for the OpenID round-trip. Library
  first-fetch is another ~1-2s for `GetPlayerSummaries + GetOwnedGames` in
  parallel + DB upserts. Don't optimise prematurely; add skeletons.
- **`priority` on the first 4 `next/image`**s above the fold kills the
  "LCP: add loading=eager" warning. Pattern: `priority={i < 4}` in the
  map — see `src/app/library/page.tsx` and `src/app/squad/ready/page.tsx`.

## Ops

- **Dev servers orphan on Ctrl-C / `TaskStop`** on Windows — npm dies but the
  child `node` survives and keeps port 3000 bound. If a fresh `npm run dev`
  fails with "another next dev server is already running", find the PID in
  the log message and `taskkill //PID <pid> //F`. HMR on the orphan still
  works, so sometimes the fastest thing is to just test against the orphan.
