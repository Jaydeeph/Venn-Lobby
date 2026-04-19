# Phase 3 — SteamSpy Tags + Pre-Seed Bootstrap Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add SteamSpy-backed tag enrichment (14-day TTL) that runs fire-and-forget alongside existing Store API enrichment, plus a one-time pre-seed script that bootstraps `game_metadata` with ~250 top multiplayer games so most users see a warm cache on their first squad lookup.

**Architecture:** A second module-singleton token bucket (`steamSpyLimiter`, 1 per second) throttles calls to `steamspy.com/api.php?request=appdetails`. A new client (`src/lib/steam-spy.ts`) returns `null` on any failure — SteamSpy is treated as optional, never as a blocker. A new orchestrator function (`enrichTagsForAppIds`) in `src/lib/enrichment.ts` checks `game_metadata.steamspyFetchedAt` and upserts `tags` + the new timestamp. The batch route (`POST /api/enrich/batch`) kicks this off fire-and-forget in parallel with `enrichAppIds`, so clients never wait for SteamSpy. A standalone `scripts/seed-metadata.ts` fetches SteamSpy's top-100 lists, dedupes into ~250 appIds, and runs both enrichment paths to warm the cache.

**Tech Stack:** TypeScript, Next.js 16 Route Handler (unchanged), Drizzle ORM on `neon-http`, vitest, `tsx` (already installed) for the script, `@next/env` for loading `.env.local` inside the script.

**Scope boundary:** Session 7 takes ONLY `tags` from SteamSpy. Median playtime, owner-count estimates, and any other SteamSpy fields are deferred to whichever later session actually needs them (most likely Phase 4 scoring). This keeps this session free of schema migrations.

---

## File Structure

**New files:**

- `src/lib/steam-spy.ts` — typed client, mirrors `src/lib/steam-store.ts` pattern.
- `src/lib/steam-spy.test.ts` — unit tests.
- `scripts/seed-metadata.ts` — standalone Node script (invoked via `npx tsx`).

**Modified files:**

- `src/lib/rate-limiter.ts` — add `steamSpyLimiter` singleton (1/sec).
- `src/lib/enrichment.ts` — add `enrichTagsForAppIds()` exported function + constant `STEAMSPY_TTL_MS`.
- `src/lib/enrichment.test.ts` — add 4 new tests for the tag enrichment function.
- `src/types/steam.ts` — append `SteamSpyAppDetails` type.
- `src/app/api/enrich/batch/route.ts` — fire-and-forget `enrichTagsForAppIds(appIds)` alongside the existing `enrichAppIds`.
- `agent_docs/data-layer.md` — document SteamSpy limiter + 14d TTL.
- `agent_docs/architecture.md` — add `steam-spy.ts` + `scripts/` to directory map, update Progress.

**Not touched:**

- `src/lib/db/schema.ts` — the `tags` (jsonb array) and `steamspyFetchedAt` columns already exist. No migration.
- `src/components/GameCard.tsx` — tags don't surface in the UI this session; they're DB-only for Phase 4 scoring.
- Batch endpoint response shape — unchanged. Clients get Store data as before.

---

## Task 1: Add `steamSpyLimiter` to `rate-limiter.ts`

**Files:**
- Modify: `D:\Web Development\VennLobby\src\lib\rate-limiter.ts` (append)

- [ ] **Step 1: Append the SteamSpy limiter**

After the existing `steamStoreLimiter` export (the file ends at line 63 with a closing `});`), append:

```ts

// SteamSpy: 1 request per second (global). SteamSpy is an optional enrichment
// layer — it's flaky and its failures must never block our endpoints.
export const steamSpyLimiter = new TokenBucket({
  capacity: 1,
  refillAmount: 1,
  refillIntervalMs: 1000,
});
```

- [ ] **Step 2: Verify tests still pass**

Run:
```bash
cd 'D:/Web Development/VennLobby' && npm test
```
Expected: 17 passed — no change in test count; we're only adding an export, not altering `TokenBucket` behavior.

- [ ] **Step 3: Commit**

```bash
cd 'D:/Web Development/VennLobby' && git add src/lib/rate-limiter.ts && git commit -m "feat(rate-limiter): add SteamSpy limiter (1/sec)"
```

---

## Task 2: SteamSpy API Client (TDD)

**Files:**
- Modify: `D:\Web Development\VennLobby\src\types\steam.ts` (append)
- Create: `D:\Web Development\VennLobby\src\lib\steam-spy.ts`
- Create: `D:\Web Development\VennLobby\src\lib\steam-spy.test.ts`

**Design:** Single function `fetchSteamSpyAppDetails(appId) -> Promise<SteamSpyAppDetails | null>`. Returns `null` on ANY failure (network, HTTP non-2xx, parse error, empty response body, response with no `appid` field). Does NOT throw — this is the key difference from the Store API client. SteamSpy is explicitly "optional enrichment, never a blocker" per the plan. Still calls `steamSpyLimiter.take()` before fetch so we respect the 1/sec budget even on the failure paths.

SteamSpy's response is quirky:
- Normal case: `{ appid: 570, name: "Dota 2", tags: { "MOBA": 42000, "Multiplayer": 41000 }, ... }`
- Unknown appid: `{}` (empty object) — treat as null.
- Obscure games: may include `tags: []` (empty array, not object). Normalize to `{}`.
- Maintenance / HTML error page: 200 with non-JSON body. Treat as null.

Our client normalizes to a stable shape: return `null` if ANYTHING is off; on success return `{ appId: number, name: string, tags: Record<string, number> }` (nothing else — Phase 4 can grow this later).

### Step 1: Append SteamSpy type to `src/types/steam.ts`

Open `src/types/steam.ts` (currently ends around line 92 with `StoreAppDetailsResponse`). Append:

```ts

export interface SteamSpyAppDetails {
  appId: number;
  name: string;
  tags: Record<string, number>;
}
```

### Step 2: Write the failing tests

Write EXACTLY this content to `src/lib/steam-spy.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('./rate-limiter', () => ({
  steamSpyLimiter: { take: vi.fn(async () => undefined) },
}));

import { fetchSteamSpyAppDetails } from './steam-spy';
import { steamSpyLimiter } from './rate-limiter';

describe('fetchSteamSpyAppDetails', () => {
  const originalFetch = globalThis.fetch;
  beforeEach(() => {
    vi.clearAllMocks();
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('returns normalized data for a successful lookup', async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          appid: 570,
          name: 'Dota 2',
          developer: 'Valve',
          tags: { MOBA: 42000, Multiplayer: 41000, 'Free to Play': 45000 },
        }),
        { status: 200 },
      ),
    );

    const result = await fetchSteamSpyAppDetails(570);
    expect(result).toEqual({
      appId: 570,
      name: 'Dota 2',
      tags: { MOBA: 42000, Multiplayer: 41000, 'Free to Play': 45000 },
    });
    expect(steamSpyLimiter.take).toHaveBeenCalledOnce();
  });

  it('normalizes tags:[] (empty array) into tags:{}', async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({ appid: 999, name: 'Obscure Game', tags: [] }),
        { status: 200 },
      ),
    );

    const result = await fetchSteamSpyAppDetails(999);
    expect(result).toEqual({ appId: 999, name: 'Obscure Game', tags: {} });
  });

  it('returns null for an empty response body ({})', async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response('{}', { status: 200 }),
    );
    const result = await fetchSteamSpyAppDetails(1);
    expect(result).toBeNull();
  });

  it('returns null on fetch rejection (network error)', async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new TypeError('ECONNRESET');
    });
    const result = await fetchSteamSpyAppDetails(570);
    expect(result).toBeNull();
  });

  it('returns null on HTTP non-2xx', async () => {
    globalThis.fetch = vi.fn(async () => new Response('server broke', { status: 503 }));
    const result = await fetchSteamSpyAppDetails(570);
    expect(result).toBeNull();
  });

  it('returns null on non-JSON body', async () => {
    globalThis.fetch = vi.fn(async () => new Response('<html>down</html>', { status: 200 }));
    const result = await fetchSteamSpyAppDetails(570);
    expect(result).toBeNull();
  });

  it('still takes a token from the limiter on HTTP failure (preserves budget accounting)', async () => {
    globalThis.fetch = vi.fn(async () => new Response('', { status: 500 }));
    await fetchSteamSpyAppDetails(570);
    expect(steamSpyLimiter.take).toHaveBeenCalledOnce();
  });
});
```

### Step 3: Run tests; expect failure

Run:
```bash
cd 'D:/Web Development/VennLobby' && npm test -- steam-spy
```
Expected: FAIL — "Cannot find module './steam-spy'".

### Step 4: Implement the client

Write EXACTLY this content to `src/lib/steam-spy.ts`:

```ts
import type { SteamSpyAppDetails } from '@/types/steam';
import { steamSpyLimiter } from './rate-limiter';

const STEAMSPY_BASE = 'https://steamspy.com/api.php';

interface SteamSpyRawResponse {
  appid?: number;
  name?: string;
  tags?: Record<string, number> | unknown[];
}

export async function fetchSteamSpyAppDetails(
  appId: number,
): Promise<SteamSpyAppDetails | null> {
  await steamSpyLimiter.take();

  const url = `${STEAMSPY_BASE}?request=appdetails&appid=${appId}`;

  let res: Response;
  try {
    res = await fetch(url, { cache: 'no-store' });
  } catch {
    return null;
  }

  if (!res.ok) return null;

  let body: SteamSpyRawResponse;
  try {
    body = (await res.json()) as SteamSpyRawResponse;
  } catch {
    return null;
  }

  if (typeof body.appid !== 'number' || typeof body.name !== 'string') {
    return null;
  }

  const tags: Record<string, number> =
    body.tags && !Array.isArray(body.tags) && typeof body.tags === 'object'
      ? (body.tags as Record<string, number>)
      : {};

  return {
    appId: body.appid,
    name: body.name,
    tags,
  };
}
```

### Step 5: Run tests; expect pass

Run:
```bash
cd 'D:/Web Development/VennLobby' && npm test -- steam-spy
```
Expected: `7 passed`.

### Step 6: Run full suite

Run:
```bash
cd 'D:/Web Development/VennLobby' && npm test
```
Expected: 24 tests total (4 rate-limiter + 8 steam-store + 5 enrichment + 7 steam-spy).

### Step 7: Commit

```bash
cd 'D:/Web Development/VennLobby' && git add src/types/steam.ts src/lib/steam-spy.ts src/lib/steam-spy.test.ts && git commit -m "feat(steam-spy): SteamSpy client (optional layer, null on failure)"
```

---

## Task 3: Tag Enrichment Orchestrator (TDD)

**Files:**
- Modify: `D:\Web Development\VennLobby\src\lib\enrichment.ts`
- Modify: `D:\Web Development\VennLobby\src\lib\enrichment.test.ts`

**Design:**

- New exported constant: `STEAMSPY_TTL_MS = 14 * 24 * 60 * 60 * 1000` (14 days).
- New exported function: `enrichTagsForAppIds(appIds: number[]): Promise<TagEnrichmentResult>` where `TagEnrichmentResult = { updated: number; cached: number; skipped: number }`.
- SELECTs `appId`, `steamspyFetchedAt` from `game_metadata` for the given appIds.
- For rows where `steamspyFetchedAt IS NULL` OR `now - steamspyFetchedAt >= STEAMSPY_TTL_MS` OR the appId isn't in `game_metadata` at all: fetch from SteamSpy sequentially.
- On success: upsert `tags` (normalized array-of-{name,count}) + `steamspyFetchedAt`. Preserve every other column (`name`, `is_free`, etc.) — this upsert MUST NOT clobber Store-derived fields.
- On `fetchSteamSpyAppDetails` returning `null`: increment `skipped`; DO NOT upsert (no cache poisoning — old tags remain; next call retries).
- Schema note: `tags` is `jsonb` with `$type<Array<{ name: string; count: number }>>()`. SteamSpy returns `Record<string, number>`. We must transform: `Object.entries(tags).map(([name, count]) => ({ name, count }))`, sorted by count desc.

Because this orchestrator is called fire-and-forget from the route handler, it MUST NOT throw for any reason other than a truly unrecoverable DB error (and even then, the caller will `.catch()` it). Every expected failure mode (SteamSpy returns null, HTTP error, etc.) is handled quietly inside the function.

### Step 1: Write the failing tests

Open `src/lib/enrichment.test.ts`. At the END of the file (after the existing `describe('enrichAppIds', ...)` block's closing `});`), append a NEW `describe` block. Also add the necessary imports at the top.

First, add to the TOP of the test file — the current imports end at line ~19 with `import { enrichAppIds, STORE_TTL_MS } from './enrichment';`. Change that line to:

```ts
import { enrichAppIds, enrichTagsForAppIds, STORE_TTL_MS, STEAMSPY_TTL_MS } from './enrichment';
```

Then in the `vi.mock('./steam-store', ...)` block near the top (where `StoreApiError` is defined), add a NEW `vi.mock('./steam-spy', ...)` call ALONGSIDE the existing Store mock. Place it right after the existing `vi.mock('./steam-store', ...)` block. Use this exact content:

```ts
const fetchSteamSpyAppDetails = vi.fn<(appId: number) => Promise<{
  appId: number;
  name: string;
  tags: Record<string, number>;
} | null>>();

vi.mock('./steam-spy', () => ({
  fetchSteamSpyAppDetails: (id: number) => fetchSteamSpyAppDetails(id),
}));
```

Also extend the `vi.mock('./db/schema', ...)` block — add `steamspyFetchedAt` and `tags` to the `gameMetadata` stub object:

```ts
vi.mock('./db/schema', () => ({
  gameMetadata: {
    appId: 'gm.appId',
    name: 'gm.name',
    fetchedAt: 'gm.fetchedAt',
    genres: 'gm.genres',
    categories: 'gm.categories',
    headerImageUrl: 'gm.headerImageUrl',
    releaseDate: 'gm.releaseDate',
    metacriticScore: 'gm.metacriticScore',
    isFree: 'gm.isFree',
    steamspyFetchedAt: 'gm.steamspyFetchedAt',
    tags: 'gm.tags',
  },
}));
```

Now append (at the END of the file, AFTER the closing `});` of `describe('enrichAppIds', ...)`):

```ts

describe('enrichTagsForAppIds', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-04-19T00:00:00Z'));
  });

  it('short-circuits on cache-fresh rows (steamspyFetchedAt within TTL)', async () => {
    selectMock.mockReturnValueOnce(
      chainable([
        { appId: 570, steamspyFetchedAt: new Date('2026-04-10T00:00:00Z') },
      ]),
    );

    const result = await enrichTagsForAppIds([570]);

    expect(fetchSteamSpyAppDetails).not.toHaveBeenCalled();
    expect(insertMock).not.toHaveBeenCalled();
    expect(result).toEqual({ updated: 0, cached: 1, skipped: 0 });
  });

  it('fetches and upserts stale rows (steamspyFetchedAt older than TTL)', async () => {
    selectMock.mockReturnValueOnce(
      chainable([
        {
          appId: 570,
          steamspyFetchedAt: new Date(Date.now() - STEAMSPY_TTL_MS - 1000),
        },
      ]),
    );
    fetchSteamSpyAppDetails.mockResolvedValueOnce({
      appId: 570,
      name: 'Dota 2',
      tags: { MOBA: 42000, Multiplayer: 41000 },
    });
    const onConflictDoUpdate = vi.fn(async () => undefined);
    insertMock.mockImplementation(() => ({ values: () => ({ onConflictDoUpdate }) }));

    const result = await enrichTagsForAppIds([570]);

    expect(fetchSteamSpyAppDetails).toHaveBeenCalledWith(570);
    expect(onConflictDoUpdate).toHaveBeenCalledOnce();
    expect(result).toEqual({ updated: 1, cached: 0, skipped: 0 });
  });

  it('treats rows with NULL steamspyFetchedAt as stale and fetches', async () => {
    selectMock.mockReturnValueOnce(
      chainable([{ appId: 620, steamspyFetchedAt: null }]),
    );
    fetchSteamSpyAppDetails.mockResolvedValueOnce({
      appId: 620,
      name: 'Portal 2',
      tags: { Puzzle: 10000, 'Co-op': 8000 },
    });
    const onConflictDoUpdate = vi.fn(async () => undefined);
    insertMock.mockImplementation(() => ({ values: () => ({ onConflictDoUpdate }) }));

    const result = await enrichTagsForAppIds([620]);
    expect(fetchSteamSpyAppDetails).toHaveBeenCalledWith(620);
    expect(result.updated).toBe(1);
  });

  it('skips (does NOT upsert) when SteamSpy returns null', async () => {
    selectMock.mockReturnValueOnce(chainable([{ appId: 999, steamspyFetchedAt: null }]));
    fetchSteamSpyAppDetails.mockResolvedValueOnce(null);
    const onConflictDoUpdate = vi.fn(async () => undefined);
    insertMock.mockImplementation(() => ({ values: () => ({ onConflictDoUpdate }) }));

    const result = await enrichTagsForAppIds([999]);

    expect(onConflictDoUpdate).not.toHaveBeenCalled();
    expect(result).toEqual({ updated: 0, cached: 0, skipped: 1 });
  });

  it('deduplicates the input list', async () => {
    selectMock.mockReturnValueOnce(
      chainable([
        { appId: 570, steamspyFetchedAt: new Date() },
      ]),
    );
    await enrichTagsForAppIds([570, 570, 570]);
    expect(fetchSteamSpyAppDetails).not.toHaveBeenCalled();
  });
});
```

### Step 2: Run tests; expect failure

Run:
```bash
cd 'D:/Web Development/VennLobby' && npm test -- enrichment
```
Expected: FAIL — `enrichTagsForAppIds` and `STEAMSPY_TTL_MS` aren't exported yet.

### Step 3: Implement the function in `src/lib/enrichment.ts`

Open `src/lib/enrichment.ts`. At the top, add an import for the SteamSpy client:

Find the existing line:
```ts
import { fetchStoreAppDetails, isStoreApiError } from './steam-store';
```

Add a new line directly below it:
```ts
import { fetchSteamSpyAppDetails } from './steam-spy';
```

Below the existing `export const STORE_TTL_MS = 7 * 24 * 60 * 60 * 1000;` line, add:

```ts
export const STEAMSPY_TTL_MS = 14 * 24 * 60 * 60 * 1000;
```

At the END of the file (after the closing `}` of `enrichAppIds`), append the new function and its result type:

```ts

export interface TagEnrichmentResult {
  updated: number;
  cached: number;
  skipped: number;
}

export async function enrichTagsForAppIds(
  appIds: number[],
): Promise<TagEnrichmentResult> {
  const uniqueIds = Array.from(new Set(appIds));
  if (uniqueIds.length === 0) {
    return { updated: 0, cached: 0, skipped: 0 };
  }

  const existing = (await db
    .select({
      appId: gameMetadata.appId,
      steamspyFetchedAt: gameMetadata.steamspyFetchedAt,
    })
    .from(gameMetadata)
    .where(inArray(gameMetadata.appId, uniqueIds))) as Array<{
    appId: number;
    steamspyFetchedAt: Date | null;
  }>;
  const freshnessByAppId = new Map(existing.map((r) => [r.appId, r.steamspyFetchedAt]));

  const now = Date.now();
  const toFetch: number[] = [];
  let cached = 0;
  for (const id of uniqueIds) {
    const fetchedAt = freshnessByAppId.get(id);
    if (fetchedAt && now - fetchedAt.getTime() < STEAMSPY_TTL_MS) {
      cached++;
    } else {
      toFetch.push(id);
    }
  }

  let updated = 0;
  let skipped = 0;

  for (const appId of toFetch) {
    const data = await fetchSteamSpyAppDetails(appId);
    if (data === null) {
      skipped++;
      continue;
    }

    const tagsArray = Object.entries(data.tags)
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count);

    await db
      .insert(gameMetadata)
      .values({
        appId,
        name: data.name,
        tags: tagsArray,
        steamspyFetchedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: gameMetadata.appId,
        set: {
          tags: sql`EXCLUDED.tags`,
          steamspyFetchedAt: sql`EXCLUDED.steamspy_fetched_at`,
          // Do NOT include name / other columns in the set clause — a row
          // that was previously Store-enriched must keep its Store data.
          // We only set `name` on INSERT (for brand-new rows) via the values
          // above; on conflict, we only touch tags + steamspy_fetched_at.
        },
      });

    updated++;
  }

  return { updated, cached, skipped };
}
```

**Why only `tags` + `steamspyFetchedAt` in the SET clause:** If the row was already Store-enriched (Session 6), it has `name`, `is_free`, `genres`, `categories`, etc. We must not overwrite any of those with SteamSpy data. On conflict, only tag-specific columns change. For brand-new rows (where SteamSpy saw the appid first), the INSERT path populates `name` from the SteamSpy payload — imperfect but acceptable; the next Store enrichment will overwrite with the canonical name.

### Step 4: Run tests; expect pass

Run:
```bash
cd 'D:/Web Development/VennLobby' && npm test -- enrichment
```
Expected: `10 passed` (5 existing + 5 new).

### Step 5: Run full suite

Run:
```bash
cd 'D:/Web Development/VennLobby' && npm test
```
Expected: 29 passed (4 + 8 + 10 + 7).

### Step 6: Commit

```bash
cd 'D:/Web Development/VennLobby' && git add src/lib/enrichment.ts src/lib/enrichment.test.ts && git commit -m "feat(enrichment): tag enrichment via SteamSpy (14d TTL, preserves Store data)"
```

---

## Task 4: Wire SteamSpy into `/api/enrich/batch` (Fire-and-Forget)

**Files:**
- Modify: `D:\Web Development\VennLobby\src\app\api\enrich\batch\route.ts`

**Design:** After validation passes and we're about to call `enrichAppIds(appIds)`, ALSO kick off `enrichTagsForAppIds(appIds)` but do NOT await it. Catch any rejection with a `console.error` so unhandled-rejection warnings never fire. The endpoint returns Store data as before; SteamSpy updates the DB asynchronously in the background.

**Why fire-and-forget:** SteamSpy is rate-limited at 1/sec. For 25 appIds, waiting for SteamSpy would add up to 25 seconds to every request — unacceptable. Awaiting Store (which has a larger budget per-call) is fine.

- [ ] **Step 1: Edit the route handler**

In `src/app/api/enrich/batch/route.ts`, find the `try { const result = await enrichAppIds(appIds); ...` block near the bottom. Replace the entire `try { ... }` block with:

```ts
  // Kick off SteamSpy enrichment in the background — it's rate-limited to
  // 1 req/sec and shouldn't block the response. DB updates happen async.
  enrichTagsForAppIds(appIds).catch((err) => {
    console.error('Background SteamSpy enrichment failed:', err);
  });

  try {
    const result = await enrichAppIds(appIds);
    return NextResponse.json(result);
  } catch (err) {
    console.error('Enrichment error in /api/enrich/batch:', err);
    return NextResponse.json(
      { error: 'Enrichment failed', code: 'UNKNOWN' },
      { status: 500 },
    );
  }
```

Also update the import line at the top of the file. Find:
```ts
import { enrichAppIds } from '@/lib/enrichment';
```

Change to:
```ts
import { enrichAppIds, enrichTagsForAppIds } from '@/lib/enrichment';
```

- [ ] **Step 2: Typecheck + lint + test**

Run:
```bash
cd 'D:/Web Development/VennLobby' && npx tsc --noEmit && npm run lint && npm test
```
Expected: zero tsc errors, zero lint warnings, 29 tests passing.

- [ ] **Step 3: Manual smoke test**

Start the dev server:
```bash
cd 'D:/Web Development/VennLobby' && npm run dev
```
Use `run_in_background: true`. Wait 8 seconds (`sleep 8`).

Hit the endpoint. Response body (PowerShell-friendly — use double-quoted JSON with backslash-escaped inner quotes, or paste into Invoke-RestMethod):

```bash
curl -s -X POST http://localhost:3000/api/enrich/batch -H "Content-Type: application/json" -d "{\"appIds\":[570,620,440]}" --max-time 30
```

Expected: 200 OK. Body is the same shape as before (`{ enriched, cached, failed }`). SteamSpy is happening in background — the response WILL NOT reflect it. Wait ~10 seconds for the background enrichment to complete (SteamSpy is 1/sec, 3 appIds = 3s + DB writes).

Then query the DB via Drizzle Studio or a one-liner:
```bash
cd 'D:/Web Development/VennLobby' && npx tsx -e "import { db } from './src/lib/db'; import { gameMetadata } from './src/lib/db/schema'; import { inArray } from 'drizzle-orm'; db.select({ appId: gameMetadata.appId, name: gameMetadata.name, tagsCount: gameMetadata.tags, ts: gameMetadata.steamspyFetchedAt }).from(gameMetadata).where(inArray(gameMetadata.appId, [570,620,440])).then(r => { console.log(JSON.stringify(r, null, 2)); process.exit(0); });"
```

Expected: three rows, each with a non-empty `tagsCount` array (e.g. Dota 2's tags include MOBA, Multiplayer, etc.) and a recent `ts`. If all three show `tagsCount: []` and `ts: null`, SteamSpy didn't run — check the dev-server log for the fire-and-forget `.catch` output.

- [ ] **Step 4: Stop the dev server**

Use TaskStop on the background process. If the port 3000 stays bound, follow the gotchas pattern (`tasklist //FI 'IMAGENAME eq node.exe'` → `taskkill //PID <pid> //F`).

- [ ] **Step 5: Commit**

```bash
cd 'D:/Web Development/VennLobby' && git add src/app/api/enrich/batch/route.ts && git commit -m "feat(api): kick off SteamSpy enrichment in background from /api/enrich/batch"
```

---

## Task 5: Pre-Seed Script

**Files:**
- Create: `D:\Web Development\VennLobby\scripts\seed-metadata.ts`

**Design:**
- Fetches three SteamSpy top-100 lists: `top100in2weeks`, `top100forever`, `top100owned` — each returns `Record<string, { appid: number; name: string; ... }>` (numeric-string-keyed object).
- Dedupes appIds across all three lists → ~200–250 unique entries.
- Invokes `enrichAppIds(chunkOf25)` and `enrichTagsForAppIds(chunkOf25)` in PARALLEL for each batch of 25 appIds.
- Logs progress every batch.
- Loads `.env.local` via `@next/env` so `DATABASE_URL` is available.
- Invoked with `npx tsx scripts/seed-metadata.ts`. Takes 5–15 minutes depending on Store API budget state.
- Idempotent: if interrupted, a second run skips already-fresh rows via the TTL check inside the orchestrators.

### Step 1: Create the `scripts/` directory

Run:
```bash
mkdir -p 'D:/Web Development/VennLobby/scripts'
```

### Step 2: Write the script

Write EXACTLY this content to `D:\Web Development\VennLobby\scripts\seed-metadata.ts`:

```ts
/**
 * scripts/seed-metadata.ts
 *
 * One-time pre-seed to warm the game_metadata cache with ~250 top multiplayer
 * games sourced from SteamSpy's top-100 lists.
 *
 * Run with:
 *   npx tsx scripts/seed-metadata.ts
 *
 * Takes 5–15 minutes depending on rate-limiter state. Idempotent — re-running
 * after an interruption skips rows that are already within TTL.
 */
import { loadEnvConfig } from '@next/env';
loadEnvConfig(process.cwd());

import { enrichAppIds, enrichTagsForAppIds } from '../src/lib/enrichment';
import { steamSpyLimiter } from '../src/lib/rate-limiter';

const LISTS = ['top100in2weeks', 'top100forever', 'top100owned'] as const;
const CHUNK_SIZE = 25;

interface TopListEntry {
  appid: number;
  name?: string;
}

async function fetchTopList(request: string): Promise<number[]> {
  await steamSpyLimiter.take();
  const url = `https://steamspy.com/api.php?request=${request}`;
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) {
    console.warn(`[seed] ${request} → HTTP ${res.status}, skipping`);
    return [];
  }
  const body = (await res.json()) as Record<string, TopListEntry>;
  return Object.values(body)
    .map((e) => e.appid)
    .filter((id): id is number => typeof id === 'number' && id > 0);
}

async function main() {
  console.log('[seed] Collecting appIds from SteamSpy top-100 lists...');
  const all: number[] = [];
  for (const list of LISTS) {
    const ids = await fetchTopList(list);
    console.log(`[seed]   ${list}: ${ids.length} appIds`);
    all.push(...ids);
  }

  const uniqueIds = Array.from(new Set(all));
  console.log(`[seed] Unique appIds after dedup: ${uniqueIds.length}`);

  if (uniqueIds.length === 0) {
    console.error('[seed] No appIds to seed — SteamSpy may be down. Aborting.');
    process.exit(1);
  }

  const chunks: number[][] = [];
  for (let i = 0; i < uniqueIds.length; i += CHUNK_SIZE) {
    chunks.push(uniqueIds.slice(i, i + CHUNK_SIZE));
  }

  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    console.log(
      `[seed] Chunk ${i + 1}/${chunks.length} (${chunk.length} appIds) — enriching...`,
    );
    const [storeResult, tagsResult] = await Promise.all([
      enrichAppIds(chunk),
      enrichTagsForAppIds(chunk),
    ]);
    console.log(
      `[seed]   Store: ${storeResult.enriched.length} enriched, ${storeResult.cached.length} cached, ${storeResult.failed.length} failed`,
    );
    console.log(
      `[seed]   Tags:  ${tagsResult.updated} updated, ${tagsResult.cached} cached, ${tagsResult.skipped} skipped`,
    );
  }

  console.log('[seed] Done.');
  process.exit(0);
}

main().catch((err) => {
  console.error('[seed] Fatal error:', err);
  process.exit(1);
});
```

### Step 3: Typecheck

Run:
```bash
cd 'D:/Web Development/VennLobby' && npx tsc --noEmit
```
Expected: zero errors. The script imports from `../src/lib/...` relative paths (NOT the `@/` alias, because tsx doesn't resolve tsconfig paths by default outside Next's toolchain).

### Step 4: Dry-run the script (optional — skip if you trust the code)

The script is the kind of thing you'd verify by actually running it once in the dev environment. It's safe to run: idempotent, non-destructive, just populates `game_metadata`. If you want to verify:

```bash
cd 'D:/Web Development/VennLobby' && npx tsx scripts/seed-metadata.ts
```

Expected: logs "Unique appIds after dedup: ~250" followed by "Chunk N/M" progress lines. Can safely Ctrl-C after 1–2 chunks to confirm it's working — the partial state persists and the next run resumes from there.

**If skipping the dry run**, just proceed to commit.

### Step 5: Commit

```bash
cd 'D:/Web Development/VennLobby' && git add scripts/seed-metadata.ts && git commit -m "feat(scripts): seed-metadata bootstrap for top-~250 multiplayer games"
```

---

## Task 6: Agent Docs Update + Session Commit

**Files:**
- Modify: `D:\Web Development\VennLobby\agent_docs\data-layer.md`
- Modify: `D:\Web Development\VennLobby\agent_docs\architecture.md`

- [ ] **Step 1: Update `agent_docs/data-layer.md`**

In the "Rate limits" section, REPLACE the `- **SteamSpy**: 1 per second, global. Deferred to Session 7.` line with:

```md
- **SteamSpy**: 1 request / second, global (shared across all users).
  Implemented in `src/lib/rate-limiter.ts` (`steamSpyLimiter`). Used by
  `src/lib/steam-spy.ts` and the pre-seed script. SteamSpy is optional —
  its client returns `null` on any failure rather than throwing, so it
  never blocks an enrichment request.
```

Also extend the "Caching strategy" section. Directly below the existing "Game metadata (Store API)" bullet, add a new bullet:

```md
- **Game tags (SteamSpy)**: 14-day TTL in `game_metadata.steamspy_fetched_at`.
  Orchestrated by `enrichTagsForAppIds()` in `src/lib/enrichment.ts`. Called
  fire-and-forget from `POST /api/enrich/batch` — the endpoint never waits
  for SteamSpy. Populates the `tags` jsonb column (`Array<{name, count}>`).
  Failures are silent (row is skipped; existing tags preserved for retry).
```

- [ ] **Step 2: Update `agent_docs/architecture.md`**

**Edit A (Progress section):** Replace the Progress block at the bottom of the file with:

```md
## Progress

Phase 0, 1, 2 complete. Phase 3 complete: Store API enrichment (Session 6) +
SteamSpy tag enrichment + pre-seed script (Session 7). Phase 4 scoring
algorithm next — see `docs/PLAN.md`.
```

**Edit B (Directory map — `src/lib/`):** Insert `steam-spy.ts` alphabetically after `steam-api.ts`. The section should end up looking like:

```
│   ├── enrichment.ts          Orchestrates Store + SteamSpy enrichment
│   ├── rate-limiter.ts        Module-singleton token buckets (Store 200/5min, SteamSpy 1/sec)
│   ├── steam-api.ts           Server-side Steam proxy, typed errors
│   ├── steam-spy.ts           SteamSpy API client (optional, null on failure)
│   └── steam-store.ts         Steam Store API client (unauthenticated)
```

(Update the `enrichment.ts` and `rate-limiter.ts` descriptions per above — reflects the broadened scope.)

**Edit C (Add `scripts/` to the top-level map):** At the end of the Directory map code block, after the `drizzle/` line, add:

```
scripts/                       One-off operational scripts
└── seed-metadata.ts           Warm game_metadata cache with ~250 top games
```

- [ ] **Step 3: Commit**

```bash
cd 'D:/Web Development/VennLobby' && git add agent_docs/data-layer.md agent_docs/architecture.md && git commit -m "docs(agent-docs): Session 7 — SteamSpy + pre-seed"
```

- [ ] **Step 4: Verify clean tree + commit log**

```bash
cd 'D:/Web Development/VennLobby' && git status && git log --oneline -10
```

Expected: working tree clean, at least 6 new commits ahead of main's Session 6 snapshot.

---

## Self-Review

**Spec coverage (PLAN.md Phase 3 remainder):**
- ✅ SteamSpy enrichment (Task 2 + Task 3)
- ✅ 14-day TTL on `steamspy_fetched_at` (Task 3)
- ✅ Fire-and-forget from batch endpoint (Task 4)
- ✅ Pre-seed script (Task 5)
- ⏸ SteamSpy median playtime, owners estimate — explicitly deferred (scope boundary at top of plan; Phase 4 scoring will add if needed)

**Placeholder scan:** None. Every step has concrete code and exact commands.

**Type consistency:**
- `SteamSpyAppDetails` (Task 2) = `{ appId, name, tags: Record<string, number> }`. This is the INTERMEDIATE shape from the client.
- `enrichTagsForAppIds` (Task 3) transforms `Record<string, number>` into the DB shape `Array<{ name: string; count: number }>` before writing. DB column is already typed `Array<{ name: string; count: number }>` in `schema.ts`.
- `TagEnrichmentResult` = `{ updated, cached, skipped }`. The batch route doesn't consume this (fire-and-forget), but the pre-seed script logs it.
- `STEAMSPY_TTL_MS` is defined in `enrichment.ts` and imported in `enrichment.test.ts`.

**Known risks:**
1. The pre-seed script uses relative imports (`../src/lib/...`) rather than the `@/` alias because tsx doesn't resolve tsconfig paths. If the project later adopts `tsconfig-paths/register` or similar for scripts, this can be changed.
2. The batch endpoint's fire-and-forget pattern means if the Node process receives a signal mid-SteamSpy-enrichment, in-flight writes may be lost. Acceptable for a dev environment; in production behind a proper runtime (Docker), not a concern.
3. The "preserve Store data on SteamSpy-upsert" invariant is enforced by the SET clause only touching `tags` + `steamspyFetchedAt`. The INSERT values include `name` for brand-new rows, which will later be overwritten by Store enrichment. This is tested implicitly via the Task 3 tests that don't assert on `name` post-upsert — but not explicitly. A future follow-up could add a test that seeds a Store-enriched row and verifies that `name` / `genres` / etc. survive a subsequent SteamSpy enrichment. Not critical for this session.

---

**Plan complete and saved to `docs/superpowers/plans/2026-04-19-phase-3-steamspy-and-preseed.md`.** Two execution options:

**1. Subagent-Driven (recommended)** — I dispatch a fresh subagent per task, review between tasks, fast iteration.

**2. Inline Execution** — Execute tasks in this session using executing-plans, batch execution with checkpoints.

Which approach?
