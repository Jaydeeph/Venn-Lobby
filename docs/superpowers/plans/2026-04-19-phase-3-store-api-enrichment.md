# Phase 3 — Store API Metadata Enrichment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the server-side enrichment pipeline that populates `game_metadata` (genres, categories, metacritic, release date, is_free, header image) from the Steam Store API, gated by a global token-bucket rate limiter, and wire the squad intersection page to call it so multiplayer badges appear on game cards.

**Architecture:** A module-singleton token bucket (`src/lib/rate-limiter.ts`) throttles all outbound Steam Store API calls to 200 requests / 5 minutes. A typed Store client (`src/lib/steam-store.ts`) calls `store.steampowered.com/api/appdetails`. An orchestrator (`src/lib/enrichment.ts`) reads the cache, fetches only stale/missing rows sequentially through the limiter, and upserts enriched rows back into Postgres. A new route `POST /api/enrich/batch` exposes this to the browser; the `/squad/ready` page fires it after the intersection loads and re-renders with multiplayer badges.

**Tech Stack:** TypeScript, Next.js 16 Route Handler (Node runtime), Drizzle ORM on `neon-http` (no transactions — upsert-then-prune), vitest (new — added in Task 1), fetch, Zod-free (inline guards — project has no Zod).

**Scope boundary for this plan (Session 6):** Store API enrichment only. SteamSpy enrichment (tags, estimated owners) and the top-500 pre-seed script are deferred to Session 7 (separate plan) because they share the limiter but are independent subsystems.

---

## File Structure

**New files:**

- `vitest.config.ts` — vitest config with `@` path alias mirroring tsconfig.
- `src/lib/rate-limiter.ts` — pure token-bucket class + module-singleton `steamStoreLimiter`.
- `src/lib/rate-limiter.test.ts` — unit tests (deterministic via injected `now()`).
- `src/lib/steam-store.ts` — typed Store API client; no API key; uses limiter.
- `src/lib/steam-store.test.ts` — parses fixture responses, maps error shapes.
- `src/lib/enrichment.ts` — cache-aware orchestrator (`enrichAppIds(appIds)`).
- `src/lib/enrichment.test.ts` — verifies cache short-circuit, upsert values, error swallowing.
- `src/app/api/enrich/batch/route.ts` — `POST /api/enrich/batch`, body `{ appIds: number[] }`.

**Modified files:**

- `package.json` — add `vitest` devDep and `test` / `test:watch` scripts.
- `src/types/steam.ts` — add `StoreAppDetailsResponse`, `StoreAppData` interfaces.
- `src/components/GameCard.tsx` — accept optional `categories` / `isFree` props and render multiplayer badges.
- `src/app/squad/ready/page.tsx` — after `find-games` resolves, call `/api/enrich/batch` via a second `useQuery` and pass categories into `<GameCard>`.
- `agent_docs/routes.md` — add `/api/enrich/batch` row.
- `agent_docs/data-layer.md` — note rate limiter + Store API TTL.

**Not touched** (do not modify in this plan):

- `src/lib/db/schema.ts` — all Phase 3 columns (`genres`, `categories`, `tags`, `metacritic_score`, `steam_review_percent`, `release_date`, `is_free`, `fetched_at`) already exist. No migration needed.
- `src/lib/steam-api.ts` — Steam Web API only. Store API is a separate file.

---

## Task 1: Test Framework Setup (vitest)

**Why first:** Tasks 2–4 are TDD. Tests cannot run until vitest is installed and configured with the `@` path alias.

**Files:**
- Modify: `D:\Web Development\VennLobby\package.json`
- Create: `D:\Web Development\VennLobby\vitest.config.ts`

- [ ] **Step 1: Install vitest**

Run:
```bash
npm install -D vitest@^2
```
Expected: `added N packages` (no vulnerabilities that affect prod).

- [ ] **Step 2: Add test scripts to `package.json`**

In `package.json` edit the `scripts` block:

```diff
   "scripts": {
     "dev": "next dev",
     "build": "next build",
     "start": "next start",
     "lint": "eslint",
+    "test": "vitest run",
+    "test:watch": "vitest",
     "db:generate": "drizzle-kit generate",
     "db:push": "drizzle-kit push",
     "db:studio": "drizzle-kit studio"
   },
```

- [ ] **Step 3: Create `vitest.config.ts`**

Write `D:\Web Development\VennLobby\vitest.config.ts`:

```ts
import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  test: {
    environment: 'node',
    globals: false,
    include: ['src/**/*.test.ts'],
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
});
```

- [ ] **Step 4: Verify the runner boots with zero tests**

Run:
```bash
npm test
```
Expected: `No test files found` — exit code 0 or 1 depending on vitest version; acceptable either way as long as vitest itself starts (no `ENOENT` or module errors).

- [ ] **Step 5: Write a sentinel test to prove the path alias works**

Create `D:\Web Development\VennLobby\src\lib\_smoke.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { STEAM_API_KEY_HEADER } from '@/lib/steam-api';

describe('vitest bootstrap', () => {
  it('resolves the @ alias to src/', () => {
    expect(STEAM_API_KEY_HEADER).toBe('X-Steam-API-Key');
  });
});
```

- [ ] **Step 6: Run the smoke test**

Run:
```bash
npm test
```
Expected: `1 passed`. If the alias fails, the import will throw "Cannot find module '@/lib/steam-api'".

- [ ] **Step 7: Delete the smoke file**

Delete `D:\Web Development\VennLobby\src\lib\_smoke.test.ts`.

- [ ] **Step 8: Commit**

```bash
git add package.json package-lock.json vitest.config.ts
git commit -m "chore(test): add vitest with @ path alias"
```

---

## Task 2: Token-Bucket Rate Limiter (TDD)

**Files:**
- Create: `D:\Web Development\VennLobby\src\lib\rate-limiter.ts`
- Create: `D:\Web Development\VennLobby\src\lib\rate-limiter.test.ts`

**Design:** Smooth (leaky-bucket-style) refill — `tokens += elapsedMs * (refillAmount / refillIntervalMs)` on every `take()`. Injected `now()` makes tests deterministic. A `take()` that can't immediately get a token enqueues a resolver and schedules a `setTimeout` for the exact ms until the next whole token. Cap at `capacity`. FIFO queue drained on every refill tick.

- [ ] **Step 1: Write the failing tests**

Write `D:\Web Development\VennLobby\src\lib\rate-limiter.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { TokenBucket } from './rate-limiter';

describe('TokenBucket', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('grants tokens instantly while the bucket is not empty', async () => {
    const bucket = new TokenBucket({ capacity: 3, refillAmount: 3, refillIntervalMs: 1000 });
    await expect(bucket.take()).resolves.toBeUndefined();
    await expect(bucket.take()).resolves.toBeUndefined();
    await expect(bucket.take()).resolves.toBeUndefined();
  });

  it('queues a 4th take() when the bucket is exhausted', async () => {
    const bucket = new TokenBucket({ capacity: 2, refillAmount: 2, refillIntervalMs: 1000 });
    await bucket.take();
    await bucket.take();

    let resolved = false;
    const pending = bucket.take().then(() => {
      resolved = true;
    });

    await vi.advanceTimersByTimeAsync(100);
    expect(resolved).toBe(false);

    // Enough wall time to refill 1 token (rate = 2 tokens/sec, so 1 token takes 500ms).
    await vi.advanceTimersByTimeAsync(500);
    await pending;
    expect(resolved).toBe(true);
  });

  it('caps at capacity no matter how long it sat idle', async () => {
    const bucket = new TokenBucket({ capacity: 2, refillAmount: 2, refillIntervalMs: 1000 });
    await vi.advanceTimersByTimeAsync(10_000);
    await bucket.take();
    await bucket.take();
    let third = false;
    bucket.take().then(() => { third = true; });
    await vi.advanceTimersByTimeAsync(100);
    expect(third).toBe(false); // no free 3rd token despite 10s idle
  });

  it('drains the FIFO queue as tokens replenish', async () => {
    const bucket = new TokenBucket({ capacity: 1, refillAmount: 1, refillIntervalMs: 1000 });
    await bucket.take();
    const order: number[] = [];
    const p1 = bucket.take().then(() => order.push(1));
    const p2 = bucket.take().then(() => order.push(2));
    const p3 = bucket.take().then(() => order.push(3));
    await vi.advanceTimersByTimeAsync(3000);
    await Promise.all([p1, p2, p3]);
    expect(order).toEqual([1, 2, 3]);
  });
});
```

- [ ] **Step 2: Run tests; expect failure**

Run:
```bash
npm test -- rate-limiter
```
Expected: `FAIL` — `Cannot find module './rate-limiter'` or similar. This proves the tests actually run the target code.

- [ ] **Step 3: Implement the rate limiter**

Write `D:\Web Development\VennLobby\src\lib\rate-limiter.ts`:

```ts
interface TokenBucketOptions {
  capacity: number;
  refillAmount: number;
  refillIntervalMs: number;
}

export class TokenBucket {
  private tokens: number;
  private lastRefillMs: number;
  private readonly ratePerMs: number;
  private readonly queue: Array<() => void> = [];
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly opts: TokenBucketOptions) {
    this.tokens = opts.capacity;
    this.lastRefillMs = Date.now();
    this.ratePerMs = opts.refillAmount / opts.refillIntervalMs;
  }

  private refill(): void {
    const now = Date.now();
    const elapsed = now - this.lastRefillMs;
    if (elapsed <= 0) return;
    this.tokens = Math.min(this.opts.capacity, this.tokens + elapsed * this.ratePerMs);
    this.lastRefillMs = now;
    this.drain();
  }

  private drain(): void {
    while (this.tokens >= 1 && this.queue.length > 0) {
      this.tokens -= 1;
      const resolve = this.queue.shift()!;
      resolve();
    }
    if (this.queue.length > 0 && this.timer === null) {
      const msUntilNextToken = Math.max(1, Math.ceil((1 - this.tokens) / this.ratePerMs));
      this.timer = setTimeout(() => {
        this.timer = null;
        this.refill();
      }, msUntilNextToken);
    }
  }

  take(): Promise<void> {
    this.refill();
    if (this.tokens >= 1) {
      this.tokens -= 1;
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      this.queue.push(resolve);
      this.drain();
    });
  }
}

// Steam Store API: 200 requests per 5 minutes (global, shared across all users).
// Module-singleton so the bucket persists for the lifetime of the Node process.
export const steamStoreLimiter = new TokenBucket({
  capacity: 200,
  refillAmount: 200,
  refillIntervalMs: 5 * 60 * 1000,
});
```

- [ ] **Step 4: Run tests; expect pass**

Run:
```bash
npm test -- rate-limiter
```
Expected: `4 passed`.

- [ ] **Step 5: Commit**

```bash
git add src/lib/rate-limiter.ts src/lib/rate-limiter.test.ts
git commit -m "feat(rate-limiter): token bucket for Store API (200/5min, FIFO queue)"
```

---

## Task 3: Steam Store API Client + Types (TDD)

**Files:**
- Modify: `D:\Web Development\VennLobby\src\types\steam.ts` (append)
- Create: `D:\Web Development\VennLobby\src\lib\steam-store.ts`
- Create: `D:\Web Development\VennLobby\src\lib\steam-store.test.ts`

**Design:** A single public function `fetchStoreAppDetails(appId)` that calls `https://store.steampowered.com/api/appdetails?appids={appId}&filters=basic,categories,genres,release_date,metacritic` (filters shrink response payload), parses the Store's unusual envelope (`{ "<appid>": { success: boolean, data?: {...} } }`), returns a typed `StoreAppData | null` (null on `success:false`, which Steam returns for region-locked or removed apps). Call `steamStoreLimiter.take()` before `fetch`. Wrap network/HTTP errors in a typed `StoreApiError`.

- [ ] **Step 1: Append Store API types to `src/types/steam.ts`**

Append to `D:\Web Development\VennLobby\src\types\steam.ts`:

```ts

export interface StoreCategory {
  id: number;
  description: string;
}

export interface StoreGenre {
  id: string;
  description: string;
}

export interface StoreAppData {
  type: string;
  name: string;
  steam_appid: number;
  is_free: boolean;
  header_image?: string;
  release_date?: { coming_soon: boolean; date: string };
  categories?: StoreCategory[];
  genres?: StoreGenre[];
  metacritic?: { score: number; url?: string };
}

export interface StoreAppDetailsEntry {
  success: boolean;
  data?: StoreAppData;
}

export type StoreAppDetailsResponse = Record<string, StoreAppDetailsEntry>;
```

- [ ] **Step 2: Write the failing tests**

Write `D:\Web Development\VennLobby\src\lib\steam-store.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Mock the limiter so tests don't need real timers.
vi.mock('./rate-limiter', () => ({
  steamStoreLimiter: { take: vi.fn(async () => undefined) },
}));

import { fetchStoreAppDetails, StoreApiError } from './steam-store';
import { steamStoreLimiter } from './rate-limiter';

describe('fetchStoreAppDetails', () => {
  const originalFetch = globalThis.fetch;
  beforeEach(() => {
    vi.restoreAllMocks();
    (steamStoreLimiter.take as ReturnType<typeof vi.fn>).mockClear();
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('returns parsed data for a successful lookup', async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          '570': {
            success: true,
            data: {
              type: 'game',
              name: 'Dota 2',
              steam_appid: 570,
              is_free: true,
              header_image: 'https://cdn.akamai.steamstatic.com/steam/apps/570/header.jpg',
              genres: [{ id: '1', description: 'Action' }],
              categories: [{ id: 1, description: 'Multi-player' }],
              release_date: { coming_soon: false, date: '9 Jul, 2013' },
            },
          },
        }),
        { status: 200 },
      ),
    );

    const result = await fetchStoreAppDetails(570);
    expect(result?.name).toBe('Dota 2');
    expect(result?.is_free).toBe(true);
    expect(result?.genres).toEqual([{ id: '1', description: 'Action' }]);
    expect(steamStoreLimiter.take).toHaveBeenCalledOnce();
  });

  it('returns null when Steam reports success:false (region-locked / removed)', async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ '999999': { success: false } }), { status: 200 }),
    );
    const result = await fetchStoreAppDetails(999999);
    expect(result).toBeNull();
  });

  it('returns null when the appid key is missing from the response', async () => {
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({}), { status: 200 }));
    const result = await fetchStoreAppDetails(1);
    expect(result).toBeNull();
  });

  it('throws StoreApiError with code NETWORK_ERROR on fetch rejection', async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new TypeError('ECONNRESET');
    });
    await expect(fetchStoreAppDetails(570)).rejects.toMatchObject({
      name: 'StoreApiError',
      code: 'NETWORK_ERROR',
    });
  });

  it('throws StoreApiError with code RATE_LIMITED on HTTP 429', async () => {
    globalThis.fetch = vi.fn(async () => new Response('Too Many Requests', { status: 429 }));
    await expect(fetchStoreAppDetails(570)).rejects.toMatchObject({
      name: 'StoreApiError',
      code: 'RATE_LIMITED',
    });
  });

  it('throws StoreApiError with code HTTP_ERROR on other non-2xx', async () => {
    globalThis.fetch = vi.fn(async () => new Response('server broke', { status: 503 }));
    await expect(fetchStoreAppDetails(570)).rejects.toMatchObject({
      name: 'StoreApiError',
      code: 'HTTP_ERROR',
      status: 503,
    });
  });

  it('takes a token from the limiter before the HTTP call', async () => {
    const calls: string[] = [];
    (steamStoreLimiter.take as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      calls.push('limiter');
    });
    globalThis.fetch = vi.fn(async () => {
      calls.push('fetch');
      return new Response(JSON.stringify({ '1': { success: false } }), { status: 200 });
    });
    await fetchStoreAppDetails(1);
    expect(calls).toEqual(['limiter', 'fetch']);
  });
});
```

- [ ] **Step 3: Run; expect failure**

Run:
```bash
npm test -- steam-store
```
Expected: `FAIL` — module not found.

- [ ] **Step 4: Implement the client**

Write `D:\Web Development\VennLobby\src\lib\steam-store.ts`:

```ts
import type { StoreAppData, StoreAppDetailsResponse } from '@/types/steam';
import { steamStoreLimiter } from './rate-limiter';

const STORE_BASE = 'https://store.steampowered.com/api/appdetails';
const FILTERS = 'basic,categories,genres,release_date,metacritic';

export type StoreApiErrorCode = 'NETWORK_ERROR' | 'RATE_LIMITED' | 'HTTP_ERROR' | 'PARSE_ERROR';

export class StoreApiError extends Error {
  readonly code: StoreApiErrorCode;
  readonly status?: number;
  constructor(message: string, code: StoreApiErrorCode, status?: number) {
    super(message);
    this.name = 'StoreApiError';
    this.code = code;
    this.status = status;
  }
}

export async function fetchStoreAppDetails(appId: number): Promise<StoreAppData | null> {
  await steamStoreLimiter.take();

  const url = `${STORE_BASE}?appids=${appId}&filters=${FILTERS}`;

  let res: Response;
  try {
    res = await fetch(url, { cache: 'no-store' });
  } catch {
    throw new StoreApiError('Store API network error', 'NETWORK_ERROR');
  }

  if (res.status === 429) {
    throw new StoreApiError('Store API rate limit hit', 'RATE_LIMITED', 429);
  }
  if (!res.ok) {
    throw new StoreApiError(`Store API error ${res.status}`, 'HTTP_ERROR', res.status);
  }

  let body: StoreAppDetailsResponse;
  try {
    body = (await res.json()) as StoreAppDetailsResponse;
  } catch {
    throw new StoreApiError('Store API returned non-JSON', 'PARSE_ERROR');
  }

  const entry = body[String(appId)];
  if (!entry || !entry.success || !entry.data) return null;
  return entry.data;
}

export function isStoreApiError(err: unknown): err is StoreApiError {
  return err instanceof StoreApiError;
}
```

- [ ] **Step 5: Run; expect pass**

Run:
```bash
npm test -- steam-store
```
Expected: `7 passed`.

- [ ] **Step 6: Commit**

```bash
git add src/types/steam.ts src/lib/steam-store.ts src/lib/steam-store.test.ts
git commit -m "feat(steam-store): Store API client with rate limiter + typed errors"
```

---

## Task 4: Enrichment Orchestrator (TDD)

**Files:**
- Create: `D:\Web Development\VennLobby\src\lib\enrichment.ts`
- Create: `D:\Web Development\VennLobby\src\lib\enrichment.test.ts`

**Design:**
- `enrichAppIds(appIds: number[]): Promise<EnrichmentResult>`
- TTL constant: `STORE_TTL_MS = 7 * 24 * 60 * 60 * 1000`.
- Fetch current `game_metadata` rows for the given appIds in one query.
- For each appId: if `fetched_at > now - TTL_MS`, skip ("cache hit"). Otherwise call `fetchStoreAppDetails` sequentially (respecting the limiter) and upsert.
- The schema's `fetched_at = new Date(0)` sentinel from `/api/library/me` and `/api/squad/find-games` satisfies the "stale, please enrich" condition on first call.
- On `StoreApiError`: record warning, skip row (do not upsert, leaving cache stale so we retry next time).
- Return `{ enriched: EnrichedSummary[], cached: number[], failed: FailedEntry[] }`.

- [ ] **Step 1: Write the failing tests**

Write `D:\Web Development\VennLobby\src\lib\enrichment.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { StoreAppData } from '@/types/steam';

const fetchStoreAppDetails = vi.fn<(appId: number) => Promise<StoreAppData | null>>();
const selectMock = vi.fn();
const insertMock = vi.fn();

vi.mock('./steam-store', () => ({
  fetchStoreAppDetails: (id: number) => fetchStoreAppDetails(id),
  StoreApiError: class StoreApiError extends Error {
    code: string;
    constructor(msg: string, code: string) {
      super(msg);
      this.name = 'StoreApiError';
      this.code = code;
    }
  },
  isStoreApiError: (e: unknown) => e instanceof Error && e.name === 'StoreApiError',
}));

vi.mock('./db', () => ({
  db: {
    select: (...args: unknown[]) => selectMock(...args),
    insert: (...args: unknown[]) => insertMock(...args),
  },
}));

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
  },
}));

import { enrichAppIds, STORE_TTL_MS } from './enrichment';

function chainable(rows: unknown[]) {
  const thenable = {
    from: () => thenable,
    where: () => Promise.resolve(rows),
  };
  return thenable;
}

function insertChainable() {
  return {
    values: () => ({ onConflictDoUpdate: vi.fn(async () => undefined) }),
  };
}

describe('enrichAppIds', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-04-19T00:00:00Z'));
  });

  it('short-circuits on cache-fresh rows and calls neither Store nor insert', async () => {
    selectMock.mockReturnValueOnce(
      chainable([{ appId: 570, fetchedAt: new Date('2026-04-18T00:00:00Z') }]),
    );
    insertMock.mockImplementation(insertChainable);

    const result = await enrichAppIds([570]);

    expect(fetchStoreAppDetails).not.toHaveBeenCalled();
    expect(insertMock).not.toHaveBeenCalled();
    expect(result.cached).toEqual([570]);
    expect(result.enriched).toEqual([]);
    expect(result.failed).toEqual([]);
  });

  it('enriches and upserts stale rows (fetched_at older than TTL)', async () => {
    selectMock.mockReturnValueOnce(
      chainable([{ appId: 570, fetchedAt: new Date(Date.now() - STORE_TTL_MS - 1000) }]),
    );
    fetchStoreAppDetails.mockResolvedValueOnce({
      type: 'game',
      name: 'Dota 2',
      steam_appid: 570,
      is_free: true,
      header_image: 'https://cdn.akamai.steamstatic.com/steam/apps/570/header.jpg',
      genres: [{ id: '1', description: 'Action' }],
      categories: [{ id: 1, description: 'Multi-player' }],
      release_date: { coming_soon: false, date: '9 Jul, 2013' },
    });
    const onConflictDoUpdate = vi.fn(async () => undefined);
    insertMock.mockImplementation(() => ({ values: () => ({ onConflictDoUpdate }) }));

    const result = await enrichAppIds([570]);

    expect(fetchStoreAppDetails).toHaveBeenCalledWith(570);
    expect(onConflictDoUpdate).toHaveBeenCalledOnce();
    expect(result.enriched).toEqual([
      expect.objectContaining({ appId: 570, name: 'Dota 2', isFree: true }),
    ]);
    expect(result.cached).toEqual([]);
    expect(result.failed).toEqual([]);
  });

  it('treats a missing row as stale and enriches it', async () => {
    selectMock.mockReturnValueOnce(chainable([])); // no existing row
    fetchStoreAppDetails.mockResolvedValueOnce({
      type: 'game', name: 'Portal 2', steam_appid: 620, is_free: false,
    });
    const onConflictDoUpdate = vi.fn(async () => undefined);
    insertMock.mockImplementation(() => ({ values: () => ({ onConflictDoUpdate }) }));

    const result = await enrichAppIds([620]);
    expect(fetchStoreAppDetails).toHaveBeenCalledWith(620);
    expect(onConflictDoUpdate).toHaveBeenCalledOnce();
    expect(result.enriched[0].appId).toBe(620);
  });

  it('records failed rows without upserting (retry next time)', async () => {
    selectMock.mockReturnValueOnce(chainable([]));
    fetchStoreAppDetails.mockRejectedValueOnce(
      Object.assign(new Error('boom'), { name: 'StoreApiError', code: 'HTTP_ERROR' }),
    );
    const onConflictDoUpdate = vi.fn(async () => undefined);
    insertMock.mockImplementation(() => ({ values: () => ({ onConflictDoUpdate }) }));

    const result = await enrichAppIds([999]);
    expect(onConflictDoUpdate).not.toHaveBeenCalled();
    expect(result.failed).toEqual([{ appId: 999, reason: 'HTTP_ERROR' }]);
  });

  it('deduplicates the input list', async () => {
    selectMock.mockReturnValueOnce(
      chainable([{ appId: 570, fetchedAt: new Date() }]),
    );
    await enrichAppIds([570, 570, 570]);
    expect(fetchStoreAppDetails).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run; expect failure**

Run:
```bash
npm test -- enrichment
```
Expected: `FAIL` — module not found.

- [ ] **Step 3: Implement the orchestrator**

Write `D:\Web Development\VennLobby\src\lib\enrichment.ts`:

```ts
import { inArray, sql } from 'drizzle-orm';
import { db } from './db';
import { gameMetadata } from './db/schema';
import { fetchStoreAppDetails, isStoreApiError } from './steam-store';
import type { StoreAppData } from '@/types/steam';

export const STORE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface EnrichedSummary {
  appId: number;
  name: string;
  isFree: boolean;
  genres: Array<{ id: string; description: string }>;
  categories: Array<{ id: number; description: string }>;
  headerImageUrl: string | null;
  releaseDate: string | null;
  metacriticScore: number | null;
}

export interface FailedEntry {
  appId: number;
  reason: string;
}

export interface EnrichmentResult {
  enriched: EnrichedSummary[];
  cached: number[];
  failed: FailedEntry[];
}

function headerImage(data: StoreAppData): string {
  return (
    data.header_image ?? `https://cdn.akamai.steamstatic.com/steam/apps/${data.steam_appid}/header.jpg`
  );
}

export async function enrichAppIds(appIds: number[]): Promise<EnrichmentResult> {
  const uniqueIds = Array.from(new Set(appIds));
  if (uniqueIds.length === 0) {
    return { enriched: [], cached: [], failed: [] };
  }

  const existing = (await db
    .select({ appId: gameMetadata.appId, fetchedAt: gameMetadata.fetchedAt })
    .from(gameMetadata)
    .where(inArray(gameMetadata.appId, uniqueIds))) as Array<{
    appId: number;
    fetchedAt: Date;
  }>;
  const freshnessByAppId = new Map(existing.map((r) => [r.appId, r.fetchedAt]));

  const now = Date.now();
  const cached: number[] = [];
  const toFetch: number[] = [];
  for (const id of uniqueIds) {
    const fetchedAt = freshnessByAppId.get(id);
    if (fetchedAt && now - fetchedAt.getTime() < STORE_TTL_MS) {
      cached.push(id);
    } else {
      toFetch.push(id);
    }
  }

  const enriched: EnrichedSummary[] = [];
  const failed: FailedEntry[] = [];

  for (const appId of toFetch) {
    let data: StoreAppData | null;
    try {
      data = await fetchStoreAppDetails(appId);
    } catch (err) {
      const code = isStoreApiError(err) ? err.code : 'UNKNOWN';
      failed.push({ appId, reason: code });
      continue;
    }
    if (!data) {
      failed.push({ appId, reason: 'NOT_FOUND' });
      continue;
    }

    const summary: EnrichedSummary = {
      appId,
      name: data.name,
      isFree: data.is_free,
      genres: data.genres ?? [],
      categories: data.categories ?? [],
      headerImageUrl: headerImage(data),
      releaseDate: data.release_date?.date ?? null,
      metacriticScore: data.metacritic?.score ?? null,
    };

    await db
      .insert(gameMetadata)
      .values({
        appId,
        name: summary.name,
        genres: summary.genres,
        categories: summary.categories,
        headerImageUrl: summary.headerImageUrl,
        releaseDate: summary.releaseDate,
        metacriticScore: summary.metacriticScore,
        isFree: summary.isFree,
        fetchedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: gameMetadata.appId,
        set: {
          name: sql`EXCLUDED.name`,
          genres: sql`EXCLUDED.genres`,
          categories: sql`EXCLUDED.categories`,
          headerImageUrl: sql`EXCLUDED.header_image_url`,
          releaseDate: sql`EXCLUDED.release_date`,
          metacriticScore: sql`EXCLUDED.metacritic_score`,
          isFree: sql`EXCLUDED.is_free`,
          fetchedAt: sql`EXCLUDED.fetched_at`,
        },
      });

    enriched.push(summary);
  }

  return { enriched, cached, failed };
}
```

- [ ] **Step 4: Run; expect pass**

Run:
```bash
npm test -- enrichment
```
Expected: `5 passed`.

- [ ] **Step 5: Commit**

```bash
git add src/lib/enrichment.ts src/lib/enrichment.test.ts
git commit -m "feat(enrichment): orchestrate Store API calls with 7d TTL + upsert-then-prune"
```

---

## Task 5: `POST /api/enrich/batch` Route Handler

**Files:**
- Create: `D:\Web Development\VennLobby\src\app\api\enrich\batch\route.ts`

**Design:**
- `POST` body: `{ appIds: number[] }` (1–25 integers).
- No Steam API key required (Store API is unauthenticated). No session required (results are not user-specific).
- Validate: reject non-array, non-integer, out-of-range sizes → 400 `BAD_REQUEST`.
- Call `enrichAppIds()`.
- On `StoreApiError` with `RATE_LIMITED` surfacing from inside: already swallowed per-row into `failed`, so the endpoint itself never returns 429 from this path.
- Response shape: `{ enriched: EnrichedSummary[], cached: number[], failed: FailedEntry[] }`.

- [ ] **Step 1: Create directory**

Run:
```bash
mkdir -p "D:\Web Development\VennLobby\src\app\api\enrich\batch"
```

- [ ] **Step 2: Write the route handler**

Write `D:\Web Development\VennLobby\src\app\api\enrich\batch\route.ts`:

```ts
import { NextResponse } from 'next/server';
import { enrichAppIds } from '@/lib/enrichment';

const MAX_APP_IDS = 25;

interface RequestBody {
  appIds?: unknown;
}

export async function POST(request: Request) {
  let body: RequestBody;
  try {
    body = (await request.json()) as RequestBody;
  } catch {
    return NextResponse.json(
      { error: 'Invalid JSON body', code: 'BAD_REQUEST' },
      { status: 400 },
    );
  }

  const incoming = Array.isArray(body.appIds) ? body.appIds : null;
  if (!incoming) {
    return NextResponse.json(
      { error: '`appIds` must be an array', code: 'BAD_REQUEST' },
      { status: 400 },
    );
  }

  const appIds = Array.from(
    new Set(
      incoming.filter(
        (v): v is number => typeof v === 'number' && Number.isInteger(v) && v > 0,
      ),
    ),
  );

  if (appIds.length === 0) {
    return NextResponse.json(
      { error: '`appIds` must contain at least one positive integer', code: 'BAD_REQUEST' },
      { status: 400 },
    );
  }
  if (appIds.length > MAX_APP_IDS) {
    return NextResponse.json(
      { error: `Max ${MAX_APP_IDS} appIds per request`, code: 'TOO_MANY_APP_IDS' },
      { status: 400 },
    );
  }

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
}
```

- [ ] **Step 3: Smoke-test the route manually**

Run (from project root, in one terminal):
```bash
npm run dev
```

And in another terminal:
```bash
curl -i -X POST http://localhost:3000/api/enrich/batch \
  -H 'Content-Type: application/json' \
  -d '{"appIds":[570,620]}'
```

Expected: HTTP 200, JSON body with `enriched: [...]` populated (or `cached` if you've run it before within 7 days) and `failed: []`. Confirm in Neon that `game_metadata.genres` and `categories` are populated for rows 570 and 620.

- [ ] **Step 4: Validation smoke**

```bash
curl -i -X POST http://localhost:3000/api/enrich/batch \
  -H 'Content-Type: application/json' \
  -d '{}'
```
Expected: HTTP 400, `{"error":"`appIds` must be an array","code":"BAD_REQUEST"}`.

```bash
curl -i -X POST http://localhost:3000/api/enrich/batch \
  -H 'Content-Type: application/json' \
  -d '{"appIds":[]}'
```
Expected: HTTP 400, `BAD_REQUEST`.

- [ ] **Step 5: Commit**

```bash
git add src/app/api/enrich/batch/route.ts
git commit -m "feat(api): POST /api/enrich/batch for Store metadata enrichment"
```

---

## Task 6: Wire Enrichment Into `/squad/ready` + Multiplayer Badges

**Files:**
- Modify: `D:\Web Development\VennLobby\src\components\GameCard.tsx`
- Modify: `D:\Web Development\VennLobby\src\app\squad\ready\page.tsx`

**Design:**
- After `find-games` resolves, a second `useQuery` posts the intersection's appIds to `/api/enrich/batch` (enabled when intersection is non-empty).
- Merge enriched `categories` back into the intersection by `appId`, and pass them into `<GameCard>`.
- `<GameCard>` accepts optional `categories` and renders badges for the multiplayer-capable categories:
  - 1 = Multi-player
  - 9 = Co-op
  - 27 = Cross-Platform Multiplayer
  - 36 = Online PvP
  - 37 = Shared/Split Screen PvP
  - 38 = Online Co-op
  - 39 = Shared/Split Screen Co-op
  - 49 = PvP
- Additionally, show `Free` badge when `isFree` is true.
- No loading/error UI for the enrichment query — the page is already usable without it; enrichment is additive.

- [ ] **Step 1: Extend `GameCard` with category badges**

Replace `D:\Web Development\VennLobby\src\components\GameCard.tsx` with:

```tsx
import Image from 'next/image';

export interface GameCardCategory {
  id: number;
  description: string;
}

export interface GameCardData {
  appId: number;
  name: string | null;
  iconUrl: string | null;
  playtimeForever: number;
  playtime2Weeks: number;
  categories?: GameCardCategory[];
  isFree?: boolean;
}

interface Props {
  game: GameCardData;
  priority?: boolean;
}

const MULTIPLAYER_CATEGORY_LABELS: Record<number, string> = {
  1: 'Multi',
  9: 'Co-op',
  27: 'Cross',
  36: 'PvP',
  37: 'Local PvP',
  38: 'Online Co-op',
  39: 'Local Co-op',
  49: 'PvP',
};

export function GameCard({ game, priority = false }: Props) {
  const hours = game.playtimeForever / 60;
  const recent = game.playtime2Weeks > 0;

  const badges = game.categories
    ? dedupeBadges(
        game.categories
          .map((c) => MULTIPLAYER_CATEGORY_LABELS[c.id])
          .filter((label): label is string => Boolean(label)),
      )
    : [];

  return (
    <a
      href={`steam://run/${game.appId}`}
      className="group block overflow-hidden rounded-lg border border-zinc-800 bg-zinc-900/40 transition-colors hover:border-zinc-700 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-500/40"
      title={`Launch ${game.name ?? 'game'} in Steam`}
    >
      <div className="relative aspect-[460/215] bg-zinc-900">
        {game.iconUrl ? (
          <Image
            src={game.iconUrl}
            alt=""
            fill
            sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 25vw"
            priority={priority}
            className="object-cover transition-transform group-hover:scale-[1.02]"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-xs text-zinc-600">
            {game.appId}
          </div>
        )}
        {recent && (
          <span className="absolute right-2 top-2 rounded-full bg-emerald-500/90 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white">
            Recent
          </span>
        )}
        {game.isFree && (
          <span className="absolute left-2 top-2 rounded-full bg-sky-500/90 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white">
            Free
          </span>
        )}
      </div>
      <div className="p-3">
        <h3 className="line-clamp-2 text-sm font-medium text-zinc-100" title={game.name ?? undefined}>
          {game.name ?? `Unknown (${game.appId})`}
        </h3>
        <p className="mt-1 text-xs text-zinc-500">{formatPlaytime(hours)}</p>
        {badges.length > 0 && (
          <ul className="mt-2 flex flex-wrap gap-1">
            {badges.map((b) => (
              <li
                key={b}
                className="rounded border border-zinc-700 bg-zinc-800/60 px-1.5 py-0.5 text-[10px] font-medium text-zinc-300"
              >
                {b}
              </li>
            ))}
          </ul>
        )}
      </div>
    </a>
  );
}

function dedupeBadges(labels: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const l of labels) {
    if (!seen.has(l)) {
      seen.add(l);
      out.push(l);
    }
  }
  return out;
}

function formatPlaytime(hours: number): string {
  if (hours < 1) return 'Less than an hour';
  if (hours < 10) return `${hours.toFixed(1)} hours`;
  return `${Math.round(hours)} hours`;
}
```

- [ ] **Step 2: Add enrichment query + merge in `/squad/ready` page**

In `D:\Web Development\VennLobby\src\app\squad\ready\page.tsx`, after the existing `query` declaration (ends at the closing `});` of the `useQuery({ queryKey: ['squad', 'find-games', ... ]})` block), append a second `useQuery` and a memoised merge map. Then update the `<GameCard>` call site to pass categories.

Edit 1 — add to the imports at the top of the file (replace the existing `react` import line):

```diff
-import { useMemo } from 'react';
+import { useMemo } from 'react';
```
(no change if already present — the line is there)

Edit 2 — just below the existing `const query = useQuery<FindGamesResponse, Error>({ ... });` closing, insert:

```tsx
  const intersectionAppIds = useMemo(
    () => (query.data?.intersection ?? []).map((g) => g.appId).slice(0, 25),
    [query.data],
  );

  const enrichment = useQuery<EnrichmentResponse, Error>({
    queryKey: ['enrich', 'batch', intersectionAppIds.join(',')],
    enabled: intersectionAppIds.length > 0,
    retry: false,
    queryFn: async () => {
      const res = await fetch('/api/enrich/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ appIds: intersectionAppIds }),
      });
      return await readJsonOrError<EnrichmentResponse>(res);
    },
  });

  const categoriesByAppId = useMemo(() => {
    const map = new Map<number, Array<{ id: number; description: string }>>();
    if (!enrichment.data) return map;
    for (const g of enrichment.data.enriched) {
      map.set(g.appId, g.categories);
    }
    return map;
  }, [enrichment.data]);

  const isFreeByAppId = useMemo(() => {
    const map = new Map<number, boolean>();
    if (!enrichment.data) return map;
    for (const g of enrichment.data.enriched) {
      map.set(g.appId, g.isFree);
    }
    return map;
  }, [enrichment.data]);
```

Edit 3 — near the top of the file (below the `FindGamesResponse` interface), add:

```tsx
interface EnrichedGame {
  appId: number;
  name: string;
  isFree: boolean;
  categories: Array<{ id: number; description: string }>;
  genres: Array<{ id: string; description: string }>;
  headerImageUrl: string | null;
  releaseDate: string | null;
  metacriticScore: number | null;
}

interface EnrichmentResponse {
  enriched: EnrichedGame[];
  cached: number[];
  failed: Array<{ appId: number; reason: string }>;
}
```

Edit 4 — update `<Results data={query.data} />` so the helper receives the maps. Change the call site to:

```tsx
          <Results
            data={query.data}
            categoriesByAppId={categoriesByAppId}
            isFreeByAppId={isFreeByAppId}
          />
```

And update the `Results` function signature and the `GameCard` call inside it:

```tsx
function Results({
  data,
  categoriesByAppId,
  isFreeByAppId,
}: {
  data: FindGamesResponse;
  categoriesByAppId: Map<number, Array<{ id: number; description: string }>>;
  isFreeByAppId: Map<number, boolean>;
}) {
```

And the `GameCard` render inside `Results`:

```tsx
              <GameCard
                key={g.appId}
                priority={i < 4}
                game={{
                  appId: g.appId,
                  name: g.name,
                  iconUrl: g.iconUrl,
                  playtimeForever: g.totalPlaytime,
                  playtime2Weeks: 0,
                  categories: categoriesByAppId.get(g.appId),
                  isFree: isFreeByAppId.get(g.appId) ?? false,
                }}
              />
```

- [ ] **Step 3: Run typecheck and lint**

Run:
```bash
npx tsc --noEmit
npm run lint
```
Expected: zero errors. If `useQuery` import is missing for the new query, it's already imported at the top of the file (see existing import `import { useQuery } from '@tanstack/react-query';`). If tsc complains about `readJsonOrError` not being used on the new path, it's already imported.

- [ ] **Step 4: Run the full test suite**

Run:
```bash
npm test
```
Expected: all prior tests (rate-limiter, steam-store, enrichment) still pass — this task touches only client-side React and adds no new tests (UI is covered by manual verification).

- [ ] **Step 5: Manual end-to-end verification**

With `npm run dev` running:

1. Sign in, go to `/squad`, pick 1 friend with a shared library, click Find Games.
2. Observe `/squad/ready` renders intersection immediately with zero badges (categories = undefined).
3. Within ~2 seconds, badges appear (Multi / Co-op / etc.) on games where Steam's category data confirms multiplayer support.
4. Reload the page: badges now appear instantly (cache hit on `game_metadata`).
5. Check Neon Studio: `SELECT app_id, name, genres, categories FROM game_metadata WHERE fetched_at > NOW() - INTERVAL '1 hour';` should return populated rows.

If any badges fail to render, check the Network tab for `POST /api/enrich/batch` response.

- [ ] **Step 6: Commit**

```bash
git add src/components/GameCard.tsx src/app/squad/ready/page.tsx
git commit -m "feat(squad): enrich intersection with Store metadata + multiplayer badges"
```

---

## Task 7: Agent Docs Update + Session Commit

**Files:**
- Modify: `D:\Web Development\VennLobby\agent_docs\routes.md`
- Modify: `D:\Web Development\VennLobby\agent_docs\data-layer.md`
- Modify: `D:\Web Development\VennLobby\agent_docs\architecture.md`

- [ ] **Step 1: Add the new route to `agent_docs/routes.md`**

In the Auth matrix table, add a row before the closing of the table:

```md
| `/api/enrich/batch`               | POST   | —         | —              | Body `{ appIds: number[] }` (1–25); returns `{ enriched, cached, failed }`. Unauthenticated — Store API is public. |
```

And append the new shared error code to the "Error envelope" list:

```md
- `TOO_MANY_APP_IDS` — `/api/enrich/batch` body exceeded 25 appIds
```

- [ ] **Step 2: Update `agent_docs/data-layer.md`**

Replace the "Rate limits" section:

```md
## Rate limits

- **Steam Store API**: 200 requests / 5 minutes, global (shared across all users).
  Implemented as a module-singleton token bucket in `src/lib/rate-limiter.ts`
  (`steamStoreLimiter`). `src/lib/steam-store.ts` calls `.take()` before every
  `fetch`. Refill is smooth (`elapsedMs * rate`), queue is FIFO.
- **SteamSpy**: 1 per second, global. Deferred to Session 7.
- **Steam Web API** per-user key: 100K/day — the user's own budget, not ours.
```

And update the "Caching strategy" section's last bullet:

```md
- **Game metadata (Store API)**: 7-day TTL in `game_metadata.fetched_at`.
  Orchestrated by `enrichAppIds()` in `src/lib/enrichment.ts`. Called from
  `POST /api/enrich/batch`. The `fetched_at = new Date(0)` sentinel set by
  `/api/library/me` and `/api/squad/find-games` on first sighting is older
  than the TTL, so first visit triggers enrichment automatically.
```

- [ ] **Step 3: Update `agent_docs/architecture.md`**

Update the Progress section at the bottom:

```md
## Progress

Phase 0, 1, 2 complete. Phase 3 Store API enrichment complete (Session 6).
Phase 3 SteamSpy + pre-seed (Session 7) and Phase 4 scoring algorithm next —
see `docs/PLAN.md`.
```

And add a new entry to the Directory map under `src/lib/`:

```md
│   ├── rate-limiter.ts       Module-singleton token bucket (Store API: 200/5min)
│   ├── steam-store.ts        Steam Store API client (unauthenticated)
│   ├── enrichment.ts         Orchestrates Store API calls + upserts game_metadata
```

And under `src/app/api/`:

```md
│   │   ├── enrich/batch/     Store API enrichment endpoint
```

- [ ] **Step 4: Final session commit**

```bash
git add agent_docs/routes.md agent_docs/data-layer.md agent_docs/architecture.md
git commit -m "docs(agent-docs): Session 6 — Store API enrichment + rate limiter"
```

- [ ] **Step 5: Verify clean tree**

Run:
```bash
git status
git log --oneline -8
```
Expected: working tree clean, 7 new commits on `main` (chore/vitest, feat/rate-limiter, feat/steam-store, feat/enrichment, feat/api, feat/squad, docs/agent-docs).

---

## Self-Review

**Spec coverage (PLAN.md Phase 3):**
- ✅ Store API enrichment endpoint (Task 5)
- ✅ Global rate limiter, 200/5min (Task 2)
- ✅ Server-side TTL (7 days) (Task 4)
- ✅ `game_metadata` cache upsert (Task 4)
- ✅ Progressive loading pattern (Task 6) — intersection renders immediately, badges refine
- ⏸ SteamSpy enrichment — deferred to Session 7 (explicit scope decision at top of plan)
- ⏸ Pre-seed script — deferred to Session 7

**Placeholder scan:** None. Every step has concrete code, exact paths, exact commands.

**Type consistency:** `EnrichedSummary` is defined once (Task 4) and mirrored as `EnrichedGame` on the wire response type in `/squad/ready/page.tsx` (Task 6 Edit 3). The field names match (`appId`, `name`, `isFree`, `categories`, `genres`, `headerImageUrl`, `releaseDate`, `metacriticScore`). `GameCardCategory` (Task 6 Step 1) has the same shape as `StoreCategory` (Task 3). `steamStoreLimiter` is the singleton name used in Task 2 and imported in Task 3. `STORE_TTL_MS` is exported from `enrichment.ts` and referenced by the test.

**Risks:**
1. Rate-limiter test's fake timer interaction with `setTimeout` inside the class can be flaky if the implementation schedules refills inside a promise microtask. The tests use `vi.advanceTimersByTimeAsync` which flushes both. Monitor Step 4 of Task 2 — if any test hangs, the first thing to check is whether the `setTimeout` in `drain()` is being scheduled correctly.
2. Vitest + Next.js 16: vitest v2 is stable with Node test env and plain TS files. We're not testing any Next.js server components, so no special vite plugin needed. If Task 1 Step 6 fails with import-resolution errors, add `"paths"` to `tsconfig.json`'s `compilerOptions` (already present) and verify `vitest.config.ts`'s `resolve.alias`.
3. Manual verification in Task 6 Step 5 depends on having at least one real intersection with ≥1 multiplayer game. Dota 2 (570) and Portal 2 (620) both have multiplayer categories — they're reliable fallbacks.

---

**Plan complete and saved to `docs/superpowers/plans/2026-04-19-phase-3-store-api-enrichment.md`. Two execution options:**

**1. Subagent-Driven (recommended)** — I dispatch a fresh subagent per task, review between tasks, fast iteration.

**2. Inline Execution** — Execute tasks in this session using executing-plans, batch execution with checkpoints.

**Which approach?**
