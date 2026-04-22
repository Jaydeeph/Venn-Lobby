# Phase 5 (Session 10) — Shareable Results Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Materialise squad recommendations into the existing `squad_sessions` table and surface them at a public `/results/:sessionId` URL with Open Graph meta, so a user can send a single link in a group chat and everyone — signed in or not — sees the same ranked picks.

**Architecture:** A new `POST /api/sessions` endpoint calls the same pure `buildRecommendation()` orchestrator used by `/api/recommend`, then persists the full response as JSONB in `squad_sessions.results` and returns the UUID. A public `/results/[sessionId]` page is a Next 16 server component that reads the row via Drizzle, renders the frozen snapshot (no client fetching), and exports `generateMetadata()` for link-preview cards. The `/squad/ready` page automatically creates a session once recommendations resolve and presents a copy-to-clipboard share widget. The existing `/api/recommend` route is refactored to share a `computeRecommendation()` helper with the new endpoint — no behaviour change, just DRY.

**Tech Stack:** Next.js 16 server components (async `params: Promise<...>` + `generateMetadata`), Drizzle ORM on `neon-http`, existing `buildRecommendation()` from `src/lib/algorithm/recommend.ts`. No new dependencies, no schema changes.

---

## Scope boundary

**In scope:**
- `POST /api/sessions` (session-auth'd) creating a materialised squad session.
- `src/lib/recommend-service.ts` extracting shared DB-fetch + `buildRecommendation` logic (tiny refactor).
- `src/lib/sessions.ts` with `getSquadSession(id)` helper (used only by the results page).
- Public `/results/[sessionId]` page rendering a frozen session.
- `generateMetadata` on the results page producing OG + Twitter Card tags.
- `/squad/ready` auto-creating a session after recommend resolves; shows copy-to-clipboard share widget.
- Expiry handling: sessions older than `expiresAt` (default 30 days, per existing schema) return 404/not-found.
- Agent docs + CLAUDE.md auth matrix update.

**Out of scope for Session 10 (Phase 5 continues):**
- Filter / sort controls on results page — Session 11.
- Familiar↔Novel preference slider — Session 11.
- Responsive polish + skeleton loaders — Session 12.
- `GET /api/sessions/:id` JSON endpoint — YAGNI; page reads DB directly. Add when a client-side feature needs it.
- Session expiry cleanup job — acceptable to let rows accumulate for MVP.
- OG image generation via `opengraph-image.tsx` — we use a static OG image URL pointing at the top game's Steam header instead (no image-generation complexity).

---

## File Structure

**New files:**

| File | Responsibility |
|---|---|
| `src/lib/recommend-service.ts` | `computeRecommendation(currentUserSteamId, friendSteamIds) → Promise<RecommendResponse>`. DB-fetch + metadata assembly + `buildRecommendation()` call. Pure in the "no HTTP, no cookies" sense but does DB I/O. |
| `src/lib/sessions.ts` | `getSquadSession(id) → Promise<SquadSessionRow \| null>`. SELECT with expiry check. |
| `src/app/api/sessions/route.ts` | `POST` handler: validate body → `computeRecommendation()` → INSERT `squad_sessions` → return `{ sessionId, result }`. |
| `src/app/results/[sessionId]/page.tsx` | Public server component. Reads session via `getSquadSession`. Renders members + recommendations + near-misses. |
| `src/app/results/[sessionId]/not-found.tsx` | Next.js 16 convention for 404s thrown from `notFound()`. |

**Modified files:**

| File | What changes |
|---|---|
| `src/app/api/recommend/route.ts` | Inlined DB-fetch logic replaced with a call to `computeRecommendation()`. Behaviour identical. |
| `src/app/squad/ready/page.tsx` | After `recommend` useQuery resolves, fire a mutation hitting `POST /api/sessions` and render a copy-to-clipboard share widget with `/results/:sessionId` URL. |
| `agent_docs/routes.md` | New rows for `POST /api/sessions` and the `/results/:sessionId` page. |
| `agent_docs/architecture.md` | Progress + directory map. |
| `CLAUDE.md` | Auth matrix row for `/api/sessions/*` and `/results/:sessionId`. Project Structure diagram addition. |

**Not touched:**

- `src/lib/algorithm/*` — the pure functions stay pure.
- `src/lib/db/schema.ts` — `squadSessions` already exists with all needed columns.
- Drizzle migrations — nothing to generate.
- `/api/squad/find-games` and `/api/enrich/batch` — unchanged.

---

## Design notes

**Expiry handling.** `squad_sessions.expiresAt` defaults to `NOW() + 30 days`. `getSquadSession(id)` treats expired rows as not-found (returns `null`). The results page calls Next's `notFound()` helper when `null` is returned, triggering the `not-found.tsx` response.

**OG image strategy.** Rather than generating dynamic images, we use the Steam CDN header for the top-ranked recommendation. Fallback to a hard-coded site header if the session has zero recommendations. This dodges the complexity of `opengraph-image.tsx` for MVP.

**Auto-create vs button-click.** Session 10 auto-creates the session as soon as `recommend` resolves on `/squad/ready`. This guarantees every successful squad lookup has a shareable URL without a click, which matches the "fire off a link in chat" UX. Downside: writes a DB row on every page load. Acceptable given 30-day TTL and low expected cardinality.

**Privacy.** `POST /api/sessions` requires the authenticated user to be among the `steamIds` (it's `session.steamId + friendIds`). This prevents anyone from creating a session for a squad they aren't in. The public `GET` via the page URL exposes the stored `members` array which includes display names and avatars — this matches what a squad's members already broadcast via Steam's public profile, so no new privacy exposure.

**Next.js 16 async params.** Per `node_modules/next/dist/docs/01-app/03-api-reference/04-functions/generate-metadata.md`, dynamic routes receive `params: Promise<{...}>`. Pattern:
```ts
export async function generateMetadata(
  { params }: { params: Promise<{ sessionId: string }> }
): Promise<Metadata> {
  const { sessionId } = await params;
  ...
}
```

---

## Task 1: Extract `computeRecommendation()` helper (refactor)

**Files:**
- Create: `D:\Web Development\VennLobby\src\lib\recommend-service.ts`
- Modify: `D:\Web Development\VennLobby\src\app\api\recommend\route.ts`

**Why first:** Pulls the 80-line DB-fetch + `buildRecommendation` block out of the route handler into a reusable function. The new `POST /api/sessions` endpoint (Task 2) calls the same helper, avoiding duplication. No behaviour change; existing tests continue to pass.

### Step 1: Create `src/lib/recommend-service.ts`

Write EXACTLY this content:

```ts
import { inArray } from 'drizzle-orm';
import { db } from '@/lib/db';
import { gameMetadata, userGames, users } from '@/lib/db/schema';
import { buildRecommendation } from '@/lib/algorithm/recommend';
import type { GameMetadataFull, MemberLibraryEntry } from '@/lib/algorithm/types';
import type { RecommendMemberInput, RecommendResponse } from '@/lib/algorithm/recommend';

/**
 * Reads the squad's libraries + metadata from the DB and runs the pure
 * recommendation algorithm. Does not refresh from Steam — the client must
 * have called /api/squad/find-games first to populate user_games and
 * game_metadata.
 */
export async function computeRecommendation(
  currentUserSteamId: string,
  friendSteamIds: string[],
): Promise<RecommendResponse> {
  const allSteamIds = [currentUserSteamId, ...friendSteamIds];

  const userRows = await db
    .select({
      id: users.id,
      steamId: users.steamId,
      displayName: users.displayName,
      avatarUrl: users.avatarUrl,
    })
    .from(users)
    .where(inArray(users.steamId, allSteamIds));

  const userBySteamId = new Map(userRows.map((u) => [u.steamId, u]));

  const userIds = userRows.map((u) => u.id);
  const libraryRows = userIds.length
    ? await db
        .select({
          userId: userGames.userId,
          appId: userGames.appId,
          playtimeForever: userGames.playtimeForever,
          playtime2Weeks: userGames.playtime2Weeks,
        })
        .from(userGames)
        .where(inArray(userGames.userId, userIds))
    : [];

  const librariesByUserId = new Map<number, MemberLibraryEntry[]>();
  for (const row of libraryRows) {
    if (!librariesByUserId.has(row.userId)) librariesByUserId.set(row.userId, []);
    librariesByUserId.get(row.userId)!.push({
      appId: row.appId,
      playtimeForever: row.playtimeForever,
      playtime2Weeks: row.playtime2Weeks,
    });
  }

  const memberInputs: RecommendMemberInput[] = allSteamIds.map((steamId) => {
    const userRow = userBySteamId.get(steamId);
    const library = userRow ? (librariesByUserId.get(userRow.id) ?? []) : [];
    return {
      steamId,
      displayName: userRow?.displayName ?? null,
      avatarUrl: userRow?.avatarUrl ?? null,
      library,
      libraryAccessible: library.length > 0,
    };
  });

  const allAppIds = Array.from(
    new Set(memberInputs.flatMap((m) => m.library.map((g) => g.appId))),
  );
  const metadataRows = allAppIds.length
    ? await db
        .select({
          appId: gameMetadata.appId,
          name: gameMetadata.name,
          genres: gameMetadata.genres,
          categories: gameMetadata.categories,
          tags: gameMetadata.tags,
          metacriticScore: gameMetadata.metacriticScore,
          headerImageUrl: gameMetadata.headerImageUrl,
          isFree: gameMetadata.isFree,
        })
        .from(gameMetadata)
        .where(inArray(gameMetadata.appId, allAppIds))
    : [];

  const metadataByAppId = new Map<number, GameMetadataFull>();
  for (const row of metadataRows) {
    metadataByAppId.set(row.appId, {
      appId: row.appId,
      name: row.name,
      genres: row.genres ?? [],
      categories: row.categories ?? [],
      tags: row.tags ?? [],
      metacriticScore: row.metacriticScore ?? null,
      headerImageUrl: row.headerImageUrl ?? null,
      isFree: row.isFree,
    });
  }

  return buildRecommendation({
    members: memberInputs,
    currentUserSteamId,
    metadataByAppId,
  });
}
```

### Step 2: Replace the DB-fetch block in `/api/recommend/route.ts`

Open `src/app/api/recommend/route.ts`. Find the block starting with `const allSteamIds = [session.steamId, ...friendIds];` and ending with the final `return NextResponse.json(response);` — approximately 80 lines.

Replace the entire block with:

```ts
    const response = await computeRecommendation(session.steamId, friendIds);
    return NextResponse.json(response);
```

Update the import block at the top. Remove:

```ts
import { inArray } from 'drizzle-orm';
import { db } from '@/lib/db';
import { gameMetadata, userGames, users } from '@/lib/db/schema';
import { buildRecommendation } from '@/lib/algorithm/recommend';
import type {
  GameMetadataFull,
  MemberLibraryEntry,
} from '@/lib/algorithm/types';
import type { RecommendMemberInput } from '@/lib/algorithm/recommend';
```

Replace with a single import:

```ts
import { computeRecommendation } from '@/lib/recommend-service';
```

Keep the `NextResponse`, `requireSession`, `isAuthError` imports and the SteamID regex + MIN/MAX constants + `RequestBody` interface — those are still used for validation.

### Step 3: Typecheck + lint + tests

```bash
cd 'D:/Web Development/VennLobby' && npx tsc --noEmit && npm run lint && npm test
```
Expected: zero errors, zero warnings, 97 tests passing. The refactor preserves behaviour exactly.

### Step 4: Smoke test

Start dev server in background:
```bash
cd 'D:/Web Development/VennLobby' && npm run dev
```
Wait 8 seconds.

Verify `/api/recommend` still returns 401 without session:
```bash
curl -i -s -X POST http://localhost:3000/api/recommend -H 'Content-Type: application/json' -d '{}' --max-time 10
```
Expected: HTTP 401 `UNAUTHORIZED`. Confirms the endpoint still mounts correctly.

Stop the dev server.

### Step 5: Commit

```bash
cd 'D:/Web Development/VennLobby' && git add src/lib/recommend-service.ts src/app/api/recommend/route.ts && git commit -m "refactor(recommend): extract computeRecommendation service helper"
```

---

## Task 2: `POST /api/sessions` endpoint

**Files:**
- Create: `D:\Web Development\VennLobby\src\app\api\sessions\route.ts`

**Design:** Session-auth'd. Body mirrors `/api/recommend`'s `{ friendSteamIds }`. Calls `computeRecommendation()` from Task 1, inserts a row into `squad_sessions` with the full response as JSONB, returns `{ sessionId, result }`. The result is returned inline so the client doesn't need a second round-trip to render the shareable URL immediately.

Error codes: `BAD_REQUEST`, `TOO_FEW_FRIENDS`, `TOO_MANY_FRIENDS`, `UNAUTHORIZED`, `UNKNOWN` — same matrix as `/api/recommend`.

### Step 1: Create directory

```bash
mkdir -p 'D:/Web Development/VennLobby/src/app/api/sessions'
```

### Step 2: Write the route handler

Write EXACTLY to `src/app/api/sessions/route.ts`:

```ts
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { squadSessions } from '@/lib/db/schema';
import { isAuthError, requireSession } from '@/lib/auth/dal';
import { computeRecommendation } from '@/lib/recommend-service';

const STEAMID64_REGEX = /^7656\d{13}$/;
const MIN_FRIENDS = 1;
const MAX_FRIENDS = 5;

interface RequestBody {
  friendSteamIds?: unknown;
}

export async function POST(request: Request) {
  try {
    const session = await requireSession();

    let body: RequestBody;
    try {
      body = (await request.json()) as RequestBody;
    } catch {
      return NextResponse.json(
        { error: 'Invalid JSON body', code: 'BAD_REQUEST' },
        { status: 400 },
      );
    }

    const incoming = Array.isArray(body.friendSteamIds) ? body.friendSteamIds : [];
    const friendIds = Array.from(
      new Set(
        incoming
          .filter((v): v is string => typeof v === 'string')
          .map((v) => v.trim())
          .filter((v) => STEAMID64_REGEX.test(v))
          .filter((v) => v !== session.steamId),
      ),
    );

    if (friendIds.length < MIN_FRIENDS) {
      return NextResponse.json(
        { error: `Select at least ${MIN_FRIENDS} friend`, code: 'TOO_FEW_FRIENDS' },
        { status: 400 },
      );
    }
    if (friendIds.length > MAX_FRIENDS) {
      return NextResponse.json(
        { error: `Max ${MAX_FRIENDS} friends`, code: 'TOO_MANY_FRIENDS' },
        { status: 400 },
      );
    }

    const allSteamIds = [session.steamId, ...friendIds];
    const result = await computeRecommendation(session.steamId, friendIds);

    const [row] = await db
      .insert(squadSessions)
      .values({
        steamIds: allSteamIds,
        results: result,
      })
      .returning({ id: squadSessions.id });

    if (!row) {
      return NextResponse.json(
        { error: 'Failed to persist session', code: 'UNKNOWN' },
        { status: 500 },
      );
    }

    return NextResponse.json({ sessionId: row.id, result });
  } catch (err) {
    if (isAuthError(err)) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    }
    console.error('Error in /api/sessions:', err);
    return NextResponse.json(
      { error: 'Internal server error', code: 'UNKNOWN' },
      { status: 500 },
    );
  }
}
```

### Step 3: Typecheck + lint + tests

```bash
cd 'D:/Web Development/VennLobby' && npx tsc --noEmit && npm run lint && npm test
```
Expected: zero errors, zero warnings, 97 tests passing.

### Step 4: Smoke test

Start dev server in background, wait 8 seconds.

**Test A: 401 without session**
```bash
curl -i -s -X POST http://localhost:3000/api/sessions -H 'Content-Type: application/json' -d '{}' --max-time 10
```
Expected: HTTP 401 `UNAUTHORIZED`.

**Test B: Invalid JSON**
```bash
curl -i -s -X POST http://localhost:3000/api/sessions -H 'Content-Type: application/json' -d 'garbage' --max-time 10
```
Expected: HTTP 401 (auth gate runs before body parse; either 401 or 400 is acceptable as long as server doesn't 500).

Stop the dev server.

### Step 5: Commit

```bash
cd 'D:/Web Development/VennLobby' && git add src/app/api/sessions/route.ts && git commit -m "feat(api): POST /api/sessions persists squad recommendations as shareable snapshot"
```

---

## Task 3: `/results/[sessionId]` public page + `generateMetadata`

**Files:**
- Create: `D:\Web Development\VennLobby\src\lib\sessions.ts`
- Create: `D:\Web Development\VennLobby\src\app\results\[sessionId]\page.tsx`
- Create: `D:\Web Development\VennLobby\src\app\results\[sessionId]\not-found.tsx`

**Design:**
- `src/lib/sessions.ts` exports `getSquadSession(id)` that returns the full row or `null` if not found / expired. Used by both the page and `generateMetadata`.
- The page reads the session server-side (no client fetching), renders the frozen recommendations and near-misses. Reuses the existing `<GameCard>` component from Phase 4.
- `generateMetadata` returns OG + Twitter Card tags pointing to the top recommendation's Steam header image.
- If the session doesn't exist or is expired, Next's `notFound()` helper triggers `not-found.tsx`.

UUID validation: rejects non-UUID `sessionId` path params by treating them as not-found.

### Step 1: Create `src/lib/sessions.ts`

Write EXACTLY:

```ts
import { eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { squadSessions, type SquadSession } from '@/lib/db/schema';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Reads a squad session by UUID. Returns null if:
 * - `id` is not a valid UUID (avoids a DB trip on garbage input)
 * - no row exists
 * - the row is past its expiresAt timestamp
 */
export async function getSquadSession(id: string): Promise<SquadSession | null> {
  if (!UUID_REGEX.test(id)) return null;

  const [row] = await db
    .select()
    .from(squadSessions)
    .where(eq(squadSessions.id, id))
    .limit(1);

  if (!row) return null;
  if (row.expiresAt.getTime() < Date.now()) return null;
  return row;
}
```

### Step 2: Create `src/app/results/[sessionId]/not-found.tsx`

Write EXACTLY:

```tsx
import Link from 'next/link';

export default function NotFound() {
  return (
    <div className="flex-1 bg-zinc-950 text-zinc-50">
      <div className="mx-auto max-w-3xl px-6 py-16 text-center">
        <h1 className="text-3xl font-semibold tracking-tight">Session not found</h1>
        <p className="mt-3 text-zinc-400">
          This share link has expired or was never valid. Shared sessions last 30 days.
        </p>
        <Link
          href="/squad"
          className="mt-8 inline-flex items-center gap-2 rounded-md bg-sky-500 px-4 py-2 text-sm font-medium text-white hover:bg-sky-400"
        >
          Start a new squad
        </Link>
      </div>
    </div>
  );
}
```

### Step 3: Create `src/app/results/[sessionId]/page.tsx`

Write EXACTLY:

```tsx
import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AlertCircle, ChevronLeft } from 'lucide-react';
import { GameCard } from '@/components/GameCard';
import { getSquadSession } from '@/lib/sessions';
import type { RecommendResponse } from '@/lib/algorithm/recommend';

interface Props {
  params: Promise<{ sessionId: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { sessionId } = await params;
  const row = await getSquadSession(sessionId);

  if (!row) {
    return { title: 'Session not found — VennLobby' };
  }

  const result = row.results as RecommendResponse | null;
  const top = result?.recommendations?.[0];
  const squadName =
    result?.members
      .filter((m) => !m.isYou)
      .map((m) => m.displayName ?? m.steamId)
      .slice(0, 2)
      .join(', ') ?? 'your friends';

  const title = top
    ? `${top.name ?? 'A game'} — ${top.matchPercent}% match for your squad`
    : `Squad picks with ${squadName}`;

  const description = top
    ? `Top pick: ${top.name}. ${top.why}`
    : 'Find games your Steam squad will actually agree on.';

  const imageUrl = top?.headerImageUrl ?? undefined;

  return {
    title: `${title} · VennLobby`,
    description,
    openGraph: {
      title,
      description,
      type: 'website',
      images: imageUrl ? [{ url: imageUrl }] : undefined,
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: imageUrl ? [imageUrl] : undefined,
    },
  };
}

export default async function ResultsPage({ params }: Props) {
  const { sessionId } = await params;
  const row = await getSquadSession(sessionId);

  if (!row) notFound();

  const result = row.results as RecommendResponse | null;
  if (!result) notFound();

  const createdLabel = row.createdAt.toISOString().slice(0, 10);

  return (
    <div className="flex-1 bg-zinc-950 text-zinc-50">
      <div className="mx-auto max-w-6xl px-6 py-10">
        <Link
          href="/squad"
          className="inline-flex items-center gap-1 text-sm text-zinc-400 hover:text-zinc-200"
        >
          <ChevronLeft className="h-4 w-4" aria-hidden="true" /> Start your own squad
        </Link>

        <h1 className="mt-4 text-3xl font-semibold tracking-tight">Squad picks</h1>
        <p className="mt-2 text-zinc-400">
          Shared snapshot from {createdLabel}. Games your squad has in common, ranked by group fit.
        </p>

        <section className="mt-8">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-zinc-500">Squad</h2>
          <ul className="mt-3 flex flex-wrap gap-3">
            {result.members.map((m) => (
              <li
                key={m.steamId}
                className="flex items-center gap-3 rounded-lg border border-zinc-800 bg-zinc-900/40 px-3 py-2"
              >
                <div className="relative h-10 w-10 shrink-0 overflow-hidden rounded-md bg-zinc-900">
                  {m.avatarUrl ? (
                    <Image src={m.avatarUrl} alt="" fill sizes="40px" className="object-cover" />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-xs text-zinc-600">
                      ?
                    </div>
                  )}
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-medium text-zinc-100">
                    {m.displayName ?? m.steamId}
                  </div>
                  <div className="text-xs text-zinc-500">
                    {m.libraryAccessible
                      ? `${m.gameCount.toLocaleString()} games`
                      : 'library unavailable'}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </section>

        {result.warnings.length > 0 && (
          <section className="mt-6 rounded-lg border border-amber-900/40 bg-amber-950/10 p-4">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-amber-200">
              <AlertCircle className="h-4 w-4" aria-hidden="true" /> Not every library was available
            </h3>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-amber-100/80">
              {result.warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          </section>
        )}

        {result.recommendations.length > 0 && (
          <section className="mt-8">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-zinc-500">
              Top recommendations
            </h2>
            <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
              {result.recommendations.map((g, i) => (
                <GameCard
                  key={g.appId}
                  priority={i < 4}
                  game={{
                    appId: g.appId,
                    name: g.name,
                    iconUrl: g.headerImageUrl,
                    playtimeForever: 0,
                    playtime2Weeks: 0,
                    categories: g.categories,
                    isFree: g.isFree,
                    matchPercent: g.matchPercent,
                    why: g.why,
                  }}
                />
              ))}
            </div>
          </section>
        )}

        {result.nearMisses.length > 0 && (
          <section className="mt-10">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-zinc-500">
              Near misses
            </h2>
            <p className="mt-1 text-xs text-zinc-600">
              Games most of the squad owns — see who&apos;s missing below each card
            </p>
            <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
              {result.nearMisses.map((nm, i) => (
                <div
                  key={nm.appId}
                  className="overflow-hidden rounded-lg border border-zinc-800 bg-zinc-900/40"
                >
                  <GameCard
                    priority={i < 4}
                    game={{
                      appId: nm.appId,
                      name: nm.name,
                      iconUrl: nm.headerImageUrl,
                      playtimeForever: 0,
                      playtime2Weeks: 0,
                    }}
                  />
                  <p className="border-t border-zinc-800 bg-amber-950/10 px-3 py-2 text-xs text-amber-200/90">
                    Missing: {nm.missingDisplayNames.join(', ')}
                  </p>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
```

### Step 4: Typecheck + lint + tests

```bash
cd 'D:/Web Development/VennLobby' && npx tsc --noEmit && npm run lint && npm test
```
Expected: zero tsc errors, zero lint warnings, 97 tests still passing.

### Step 5: Smoke test

Start dev server in background, wait 8 seconds.

**Test A: Not-found UUID**
```bash
curl -i -s 'http://localhost:3000/results/00000000-0000-0000-0000-000000000000' --max-time 10 | head -20
```
Expected: HTTP 404. Body HTML contains "Session not found".

**Test B: Garbage path (not a UUID)**
```bash
curl -i -s 'http://localhost:3000/results/not-a-uuid' --max-time 10 | head -5
```
Expected: HTTP 404. `getSquadSession` rejects non-UUID input early.

**Test C: Shell renders for a valid UUID shape but no row**
(Same as A — covered.)

Stop the dev server.

### Step 6: Commit

```bash
cd 'D:/Web Development/VennLobby' && git add src/lib/sessions.ts src/app/results/[sessionId]/page.tsx src/app/results/[sessionId]/not-found.tsx && git commit -m "feat(results): public /results/:sessionId page with OG meta"
```

---

## Task 4: Wire `/squad/ready` to auto-create session + share widget

**Files:**
- Modify: `D:\Web Development\VennLobby\src\app\squad\ready\page.tsx`

**Design:** After the `recommend` useQuery lands, automatically fire a POST to `/api/sessions` with the same `friendSteamIds`. Once that resolves, display a share widget at the top of `Results` with the full shareable URL and a copy-to-clipboard button. Subsequent visits with the same squad reuse the last session ID (client-side only — server always creates a new row; de-dup is future work).

Use `useMutation` from React Query rather than `useQuery` because session creation is a side-effectful write, not a read.

### Step 1: Read the current `page.tsx`

Read `src/app/squad/ready/page.tsx` to orient. You'll edit three regions.

### Step 2: Add the session mutation and trigger

In the imports at the top, confirm `useMutation` is imported from `@tanstack/react-query`. If the existing import line is only `useQuery`, change it:

Find:
```ts
import { useQuery } from '@tanstack/react-query';
```

Replace with:
```ts
import { useMutation, useQuery } from '@tanstack/react-query';
```

Just BEFORE the `<div className="flex-1 bg-zinc-950 text-zinc-50">` JSX return (i.e. at the end of the hooks block inside `SquadReadyPage`), add these hooks:

```tsx
  const shareMutation = useMutation<{ sessionId: string }, Error, void>({
    mutationFn: async () => {
      const res = await fetch('/api/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ friendSteamIds: friendIds }),
      });
      const body = (await res.json()) as { sessionId?: string; error?: string };
      if (!res.ok || !body.sessionId) {
        throw new Error(body.error ?? `Failed with ${res.status}`);
      }
      return { sessionId: body.sessionId };
    },
  });

  useEffect(() => {
    if (
      recommend.isSuccess &&
      recommend.data &&
      recommend.data.recommendations.length > 0 &&
      !shareMutation.isPending &&
      !shareMutation.data &&
      !shareMutation.error
    ) {
      shareMutation.mutate();
    }
  }, [recommend.isSuccess, recommend.data, shareMutation]);
```

Confirm `useEffect` is imported from `react` at the top. If not, update the React import.

### Step 3: Add the share widget inside the `Results` component

Pass the mutation state into `Results`. Find the existing `<Results data={query.data} ... recommendation={recommend.data ?? null} />` and add the new prop:

```tsx
          <Results
            data={query.data}
            categoriesByAppId={categoriesByAppId}
            isFreeByAppId={isFreeByAppId}
            recommendation={recommend.data ?? null}
            shareUrl={
              shareMutation.data
                ? `/results/${shareMutation.data.sessionId}`
                : null
            }
          />
```

Update the `Results` function signature:

```tsx
function Results({
  data,
  categoriesByAppId,
  isFreeByAppId,
  recommendation,
  shareUrl,
}: {
  data: FindGamesResponse;
  categoriesByAppId: Map<number, Array<{ id: number; description: string }>>;
  isFreeByAppId: Map<number, boolean>;
  recommendation: RecommendResponse | null;
  shareUrl: string | null;
}) {
```

Just AFTER the squad-members `</section>` closing tag and BEFORE the "Top recommendations" section, insert the share widget:

```tsx
      {shareUrl && (
        <section className="mt-6 rounded-lg border border-sky-900/50 bg-sky-950/30 p-4">
          <h3 className="text-sm font-semibold text-sky-200">Share this lineup</h3>
          <p className="mt-1 text-xs text-sky-300/70">
            Anyone with this link can see the squad picks — no sign-in needed. Expires in 30 days.
          </p>
          <ShareLink href={shareUrl} />
        </section>
      )}
```

And define the `ShareLink` sub-component at the end of the file (just before `formatPlaytime` or wherever helper functions live, match the existing style):

```tsx
function ShareLink({ href }: { href: string }) {
  const [copied, setCopied] = useState(false);

  const fullUrl =
    typeof window !== 'undefined' ? `${window.location.origin}${href}` : href;

  const onCopy = async () => {
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // clipboard blocked — silent; user can copy manually
    }
  };

  return (
    <div className="mt-3 flex items-center gap-2">
      <input
        readOnly
        value={fullUrl}
        className="flex-1 rounded-md border border-sky-900/60 bg-zinc-950 px-3 py-2 text-xs font-mono text-sky-100 focus:border-sky-600 focus:outline-none"
        onFocus={(e) => e.currentTarget.select()}
      />
      <button
        type="button"
        onClick={onCopy}
        className="shrink-0 rounded-md bg-sky-500 px-3 py-2 text-xs font-semibold text-white hover:bg-sky-400"
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  );
}
```

Add `useState` to the `react` import line at the top if not already present (the existing file already imports `useMemo`, so pattern is familiar).

### Step 4: Type / lint / tests

```bash
cd 'D:/Web Development/VennLobby' && npx tsc --noEmit && npm run lint && npm test
```
Expected: zero errors, zero warnings, 97 tests passing (no new unit tests — UI-only change, manually verified).

### Step 5: Smoke test

Start dev server in background, wait 8 seconds.

```bash
curl -i -s 'http://localhost:3000/squad/ready?ids=76561198045637685' --max-time 15 | head -5
```
Expected: HTTP 200 with HTML containing "Squad picks". The actual share widget only renders after client hydration + real session + real recommend query, so full e2e is manual.

Stop the dev server.

### Step 6: Commit

```bash
cd 'D:/Web Development/VennLobby' && git add src/app/squad/ready/page.tsx && git commit -m "feat(squad): auto-create shareable session + copy-to-clipboard widget"
```

---

## Task 5: Agent docs + CLAUDE.md update

**Files:**
- Modify: `D:\Web Development\VennLobby\agent_docs\routes.md`
- Modify: `D:\Web Development\VennLobby\agent_docs\architecture.md`
- Modify: `D:\Web Development\VennLobby\CLAUDE.md`

### Step 1: Update `agent_docs/routes.md`

Read the file. In the Auth matrix, directly BEFORE the existing `/api/squad/find-games` row, add:

```md
| `/api/sessions`                   | POST   | —         | ✅             | Body `{ friendSteamIds: string[] }` (1–5); returns `{ sessionId, result }`. Persists snapshot in `squad_sessions` (30-day TTL). |
```

Add a new "Public pages" sub-section at the bottom of the Pages table, before the Client-side helpers section (or integrate into the existing Pages table):

Find the Pages table. It lists `/`, `/library`, `/squad`, `/squad/ready`, `/settings`. Add a new row at the bottom:

```md
| `/results/:sessionId` | `src/app/results/[sessionId]/page.tsx` | Public snapshot page. Reads `squad_sessions` row via `getSquadSession`. Uses `generateMetadata` for OG / Twitter Card tags pointing at the top recommendation's Steam header. Returns 404 on missing/expired. |
```

### Step 2: Update `agent_docs/architecture.md`

**Edit A — Progress section.** Replace:

```md
## Progress

Phase 0, 1, 2 complete. Phase 3 complete (Sessions 6-7). Phase 4 complete:
algorithm core (Session 8) + `/api/recommend` endpoint and UI wiring on
`/squad/ready` (Session 9). Phase 5 (results page, shareable URLs,
preference sliders) next — see `docs/PLAN.md`.
```

with:

```md
## Progress

Phase 0, 1, 2 complete. Phase 3 complete (Sessions 6-7). Phase 4 complete
(Sessions 8-9). Phase 5 in progress: shareable `/results/:sessionId` page
+ `POST /api/sessions` persistence (Session 10). Filter/sort, preference
sliders, and responsive polish next — see `docs/PLAN.md`.
```

**Edit B — Directory map.** In the `src/lib/` section, add `recommend-service.ts` and `sessions.ts` entries alphabetically. After `steam-store.ts`:

```md
│   ├── recommend-service.ts   DB-fetch + buildRecommendation orchestration (used by /api/recommend + /api/sessions)
│   ├── sessions.ts            getSquadSession helper for shareable results
│   ├── steam-api.ts           Server-side Steam proxy, typed errors
```

Adjust existing entries' tree characters as needed so `types.ts` or `algorithm/` still terminates the group correctly.

In the `src/app/api/` section, add the `sessions/` entry alphabetically (between `recommend/` and `squad/`):

```md
│   │   ├── sessions/          Shareable squad snapshot persistence
```

In the `src/app/` section, add `results/[sessionId]/` after the existing `squad/` entry:

```md
│   ├── results/[sessionId]/   Public shareable snapshot page
```

### Step 3: Update `CLAUDE.md`

**Edit A — API Route Auth Matrix.** Find the table near line ~100. Add a new row for `/api/sessions`, positioned alphabetically after `/api/recommend`:

```md
| /api/sessions        | No            | Yes                 | Persists and serves shareable snapshot |
```

And add a row for the public results page at the bottom (or integrate if a Pages-like matrix exists — the current CLAUDE.md auth matrix is API-only, so append as an API row):

The `/results/:sessionId` is a page, not an API route, so it doesn't belong in the API Route Auth Matrix. Skip that — the page is documented in `agent_docs/routes.md` (Step 1 above).

**Edit B — Project Structure diagram.** In the `src/app/api/` code block, add `sessions/` alphabetically. The expected resulting order: `auth`, `enrich`, `friends`, `library`, `recommend`, `sessions`, `squad`, `steam`, `validate-key`.

Also add `results/` as a top-level `src/app/` entry:

```
src/
├── app/                    # Next.js App Router
│   ├── api/                # Route Handlers
│   │   ├── auth/           # Steam OpenID
│   │   ├── enrich/         # Metadata enrichment (no API key)
│   │   ├── friends/        # Friend list endpoints
│   │   ├── library/        # Game library endpoints
│   │   ├── recommend/      # Recommendation algorithm
│   │   ├── sessions/       # Shareable session persistence
│   │   ├── squad/          # Squad selection and game finding
│   │   ├── steam/          # Steam utility endpoints
│   │   └── validate-key/   # API key validation
│   ├── library/            # Library view page
│   ├── results/            # Shareable results pages (/results/:sessionId)
│   ├── squad/              # Friend selection page
│   └── settings/           # API key management
```

(Read the existing diagram first; match the exact style.)

### Step 4: Commit

```bash
cd 'D:/Web Development/VennLobby' && git add agent_docs/routes.md agent_docs/architecture.md CLAUDE.md && git commit -m "docs: Session 10 — shareable results page + POST /api/sessions"
```

### Step 5: Verify clean tree + commit log

```bash
cd 'D:/Web Development/VennLobby' && git status && git log --oneline main..HEAD
```

Expected: working tree clean; 5 commits on the branch ahead of main.

---

## Self-Review

**Spec coverage:**
- ✅ `POST /api/sessions` with materialisation (Task 2)
- ✅ Public `/results/[sessionId]` page (Task 3)
- ✅ OG + Twitter Card meta via `generateMetadata` (Task 3)
- ✅ 30-day expiry via existing schema default + runtime check (Task 3's `getSquadSession` expiry gate)
- ✅ UUID validation rejects garbage path segments early (Task 3)
- ✅ `/squad/ready` auto-creates session + share widget (Task 4)
- ✅ Refactor shared helper so `/api/recommend` and `/api/sessions` don't duplicate DB fetch logic (Task 1)
- ⏸ Filter/sort controls — Session 11
- ⏸ Preference sliders — Session 11
- ⏸ Responsive polish — Session 12
- ⏸ `GET /api/sessions/:id` JSON endpoint — YAGNI; page reads DB directly

**Placeholder scan:** None. Every step contains concrete code, exact paths, exact commands.

**Type consistency:**
- `computeRecommendation(currentUserSteamId, friendSteamIds)` signature matches between Task 1's definition and Task 2's call.
- `SquadSession` type from `@/lib/db/schema` is re-used in Task 3's helper signature.
- `RecommendResponse` (from `src/lib/algorithm/recommend.ts`) is used in Task 3's page + metadata AND Task 4's share mutation response.
- `shareUrl: string | null` prop passed from `SquadReadyPage` into `Results` matches the sub-component signature.

**Risks:**
1. The `useEffect` in Task 4 that auto-fires the share mutation depends on `shareMutation` object identity. React Query's mutation hooks are stable across renders, so this should not loop; but if lint flags it, explicitly list the individual stable methods (`shareMutation.isPending`, etc.) in the dep array, or pull them into local vars.
2. `window.location.origin` in `ShareLink` — used client-side only (`typeof window !== 'undefined'` guard). On SSR the fallback is the bare path `href`, which is corrected on hydration when the component re-renders client-side. No hydration warning because the component starts as a static-ish `<input value>` that gets updated after hydration.
3. The `notFound()` call in Task 3's page triggers `not-found.tsx` which in Next 16 is rendered with a 404 status code automatically. Confirmed via docs at `node_modules/next/dist/docs/01-app/03-api-reference/04-functions/not-found.md`.
4. Session creation races the recommend query: the `useEffect` gate (`recommend.isSuccess && recommend.data && !shareMutation.*`) ensures the mutation fires exactly once per page load per successful recommend. If the user revisits with the same squad, a new DB row is created — acceptable waste for MVP; de-dup is Phase 5.5.

---

**Plan complete and saved to `docs/superpowers/plans/2026-04-20-phase-5-shareable-results.md`.** Two execution options:

**1. Subagent-Driven (recommended)** — I dispatch a fresh subagent per task, review between tasks, fast iteration.

**2. Inline Execution** — Execute tasks in this session using executing-plans, batch execution with checkpoints.

**Which approach?**
