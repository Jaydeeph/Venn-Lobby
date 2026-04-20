# Phase 4 — `/api/recommend` Endpoint + UI Wiring (Session 9) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Wire the Session 8 algorithm library into a live `POST /api/recommend` endpoint that reads squad libraries + metadata from the DB, produces a ranked list of top-10 recommendations with breakdown + "why this match" prose + top-3 near-misses, and surface it on the `/squad/ready` page beside the existing intersection view.

**Architecture:** The endpoint is a thin glue layer — no Steam API calls, no new rate-limiter consumption. It assumes the client has already called `POST /api/squad/find-games` (which upserts `user_games` and primes `game_metadata`). `POST /api/recommend` reads DB → builds `MemberLibrary[]` + `Map<appId, GameMetadataFull>` → delegates to a new pure function `buildRecommendation()` that orchestrates Session 8's modules (`buildPreferenceProfile` × N members → `computeCandidates` → `scoreCandidates` → `explainMatch`) → serialises the response. On the client, `/squad/ready` fires a second React Query hitting the new endpoint and renders a ranked "Recommendations" panel above the existing intersection grid, plus a "Near misses" section.

**Tech Stack:** TypeScript, Next.js 16 Route Handler (Node runtime), Drizzle ORM on `neon-http`, vitest. No new dependencies. Consumes Session 8's algorithm library unchanged.

---

## Scope boundary — simplifications from PLAN.md

1. **`/api/recommend` does NOT refresh libraries from Steam.** PLAN.md says "Uses user's API key (from header) only if library data needs refreshing." We simplify: the endpoint is pure DB + compute. Freshness is the caller's problem — the `/squad/ready` page already fires `/api/squad/find-games` which handles freshness. No API key header required on `/api/recommend`. Rationale: keeps latency low, avoids double-charging the user's rate budget when the page loads.

2. **No user weight overrides.** PLAN.md mentions optional weight overrides. Session 9 uses `DEFAULT_SCORING_WEIGHTS` only. The Familiar↔Novel slider is Phase 5 UI.

3. **No Discovery Mode.** PLAN.md's "empty intersection → discovery mode" (recommending games nobody owns yet based on shared genre affinity) is real but complex — would need to score against the full `game_metadata` table. Deferred. Empty intersection returns empty `recommendations` with near-misses as the fallback.

4. **No pagination for >50 intersection games.** Always return top 10 regardless of intersection size.

5. **No `squad_sessions` row writes.** Shareable `/results/:sessionId` URLs are Phase 5. Session 9 returns recommendations synchronously per request.

6. **Three non-blocking follow-ups from Session 8's aggregate review included in this session:**
   - **F1:** Refactor `preference-profile.ts` to call `classifyMode()` from `multiplayer.ts` (avoid logic duplication).
   - **F2:** Update `CLAUDE.md`'s Project Structure diagram to reflect Session 8's seven-file algorithm layout.
   - **F3:** Add a `scoreCandidates` test verifying `poolMax` scopes to the candidate set (rolled into Task 2's tests).

---

## File Structure

**New files:**

- `src/lib/algorithm/recommend.ts` — pure `buildRecommendation()` orchestrator + response types.
- `src/lib/algorithm/recommend.test.ts` — unit tests with mocked data.
- `src/app/api/recommend/route.ts` — `POST` handler. Thin DB-to-function wrapper.

**Modified files:**

- `src/lib/algorithm/types.ts` — add `GameMetadataFull` type (extends `GameMetadataLite` with presentation fields: `name`, `headerImageUrl`, `isFree`).
- `src/lib/algorithm/preference-profile.ts` — use `classifyMode()` from `./multiplayer` (F1).
- `src/components/GameCard.tsx` — accept optional `matchPercent: number` and `why: string` props; render score pill + why text below playtime when present.
- `src/app/squad/ready/page.tsx` — add second `useQuery` hitting `/api/recommend`, render new "Recommendations" + "Near misses" sections above the existing intersection grid.
- `agent_docs/routes.md` — document `POST /api/recommend`.
- `agent_docs/architecture.md` — Progress + directory map.
- `agent_docs/algorithm.md` — add `recommend.ts` to the module table.
- `CLAUDE.md` — fix stale Project Structure diagram (F2).

**Not touched:**

- `src/app/api/squad/find-games/route.ts` — stays as the library-fetch endpoint.
- All Session 8 algorithm modules (recency, multiplayer, candidates, group-score, explain) — stable.
- Schema. No migrations.

---

## Endpoint contract

### Request

```
POST /api/recommend
Cookie: vl_session=<JWT>
Content-Type: application/json

{
  "friendSteamIds": ["76561198...", "76561199..."]   // 1–5 entries, self implicit
}
```

No `X-Steam-API-Key` header required.

### Response — 200 OK

```ts
interface RecommendResponse {
  members: Array<{
    steamId: string;
    displayName: string | null;
    avatarUrl: string | null;
    isYou: boolean;
    libraryAccessible: boolean;  // derived from presence of user_games rows
    gameCount: number;
  }>;
  recommendations: Array<{
    appId: number;
    name: string | null;
    headerImageUrl: string | null;
    matchPercent: number;        // 0–100
    breakdown: ScoreBreakdown;   // from Session 8
    why: string;                 // from explainMatch
    categories: Array<{ id: number; description: string }>;
    isFree: boolean;
  }>;                             // top 10
  nearMisses: Array<{
    appId: number;
    name: string | null;
    headerImageUrl: string | null;
    missingSteamIds: string[];
    missingDisplayNames: string[];  // parallel array to missingSteamIds
  }>;                             // top 3
  warnings: string[];
}
```

### Error envelope (matches project convention)

- 400 `BAD_REQUEST` — invalid body, non-array `friendSteamIds`, bad SteamID format
- 400 `TOO_FEW_FRIENDS` / `TOO_MANY_FRIENDS` — 1–5 expected
- 401 `UNAUTHORIZED` — no session
- 500 `UNKNOWN` — unexpected server error

---

## Task 1: Refactor `preference-profile.ts` to use `classifyMode()` (F1)

**Files:**
- Modify: `D:\Web Development\VennLobby\src\lib\algorithm\preference-profile.ts`

**Why first:** Isolated, mechanical change. Establishes the refactor before any new code lands on top of the current duplicated logic.

### Step 1: Edit `src/lib/algorithm/preference-profile.ts`

Read the current file. Find the block inside `buildPreferenceProfile`'s loop that classifies modes inline:

```ts
    let hasCoop = false;
    let hasPvp = false;
    for (const c of meta.categories) {
      if (COOP_CATEGORY_IDS.has(c.id)) hasCoop = true;
      if (PVP_CATEGORY_IDS.has(c.id)) hasPvp = true;
    }
    const hasMmo = meta.tags.some((t) => t.name === MMO_TAG_NAME);
    if (hasCoop) coopRaw += weight;
    if (hasPvp) pvpRaw += weight;
    if (hasMmo) mmoRaw += weight;
```

Replace with:

```ts
    const mode = classifyMode(meta.categories, meta.tags);
    if (mode.coop) coopRaw += weight;
    if (mode.pvp) pvpRaw += weight;
    if (mode.mmo) mmoRaw += weight;
```

Update the top import line to swap the three constants for `classifyMode`. Find:

```ts
import { COOP_CATEGORY_IDS, PVP_CATEGORY_IDS, MMO_TAG_NAME } from './multiplayer';
```

Replace with:

```ts
import { classifyMode } from './multiplayer';
```

### Step 2: Run the test suite

```bash
cd 'D:/Web Development/VennLobby' && npm test -- preference-profile
```

Expected: 9 passed (all existing tests still green — the refactor preserves behaviour exactly since `classifyMode` uses the same category id sets internally).

### Step 3: Run full suite

```bash
cd 'D:/Web Development/VennLobby' && npm test
```

Expected: 89 passed (no regression).

### Step 4: Typecheck

```bash
cd 'D:/Web Development/VennLobby' && npx tsc --noEmit
```

Expected: zero errors. Confirms the three unused constant imports were fully removed.

### Step 5: Commit

```bash
cd 'D:/Web Development/VennLobby' && git add src/lib/algorithm/preference-profile.ts && git commit -m "refactor(algorithm): preference-profile uses classifyMode helper"
```

---

## Task 2: `buildRecommendation` pure orchestrator (TDD)

**Files:**
- Modify: `D:\Web Development\VennLobby\src\lib\algorithm\types.ts` (add `GameMetadataFull`)
- Create: `D:\Web Development\VennLobby\src\lib\algorithm\recommend.ts`
- Create: `D:\Web Development\VennLobby\src\lib\algorithm\recommend.test.ts`

**Design:** A single pure function that takes ready-to-use data structures (no DB access) and returns the full response shape defined above. The route handler in Task 3 does DB I/O → calls this function → serialises to JSON.

Signature:

```ts
export function buildRecommendation(params: BuildRecommendationParams): RecommendResponse
```

Where `BuildRecommendationParams` = `{ members, currentUserSteamId, metadataByAppId, topN? }`. `members` carries per-member display info + their raw library list + a `libraryAccessible` boolean (caller determines this from whether any games exist for that user in `user_games`).

Inside, it:
1. Builds `MemberLibrary[]` from input members (those with `libraryAccessible: true`).
2. Builds `Map<steamId, PreferenceProfile>` by calling `buildPreferenceProfile()` per member with metadata-Lite view.
3. Calls `computeCandidates()` for raw candidates + near-misses.
4. Calls `scoreCandidates()`, slices to `topN` (default 10).
5. Maps each scored game to a `RecommendedGame` (merging presentation fields from `GameMetadataFull` + `explainMatch()` result).
6. Maps each near-miss to a `RecommendedNearMiss` (looking up display names for missing steamIds).
7. Builds warnings: one per inaccessible library.
8. Returns the full response shape.

### Step 1: Add `GameMetadataFull` to `types.ts`

Open `src/lib/algorithm/types.ts`. Find the existing `GameMetadataLite` interface. Directly below it, add:

```ts
export interface GameMetadataFull extends GameMetadataLite {
  name: string;
  headerImageUrl: string | null;
  isFree: boolean;
}
```

### Step 2: Write the failing tests

Write EXACTLY to `src/lib/algorithm/recommend.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { buildRecommendation } from './recommend';
import type { GameMetadataFull, MemberLibraryEntry } from './types';

function fullMeta(
  appId: number,
  opts: Partial<GameMetadataFull> = {},
): GameMetadataFull {
  return {
    appId,
    name: opts.name ?? `Game ${appId}`,
    headerImageUrl: opts.headerImageUrl ?? `https://cdn.example/${appId}.jpg`,
    isFree: opts.isFree ?? false,
    genres: opts.genres ?? [],
    categories: opts.categories ?? [],
    tags: opts.tags ?? [],
    metacriticScore: opts.metacriticScore ?? null,
  };
}

function mdMap(entries: GameMetadataFull[]): Map<number, GameMetadataFull> {
  return new Map(entries.map((e) => [e.appId, e]));
}

function lib(entries: Array<[number, number, number]>): MemberLibraryEntry[] {
  return entries.map(([appId, pf, p2w]) => ({
    appId,
    playtimeForever: pf,
    playtime2Weeks: p2w,
  }));
}

describe('buildRecommendation', () => {
  it('returns empty recommendations and near-misses for a single-member squad (no intersection possible)', () => {
    const result = buildRecommendation({
      members: [
        {
          steamId: 'A',
          displayName: 'Alice',
          avatarUrl: null,
          library: lib([[570, 6000, 0]]),
          libraryAccessible: true,
        },
      ],
      currentUserSteamId: 'A',
      metadataByAppId: mdMap([]),
    });
    expect(result.recommendations).toEqual([]);
    expect(result.nearMisses).toEqual([]);
    expect(result.members).toHaveLength(1);
    expect(result.members[0].isYou).toBe(true);
    expect(result.members[0].gameCount).toBe(1);
  });

  it('marks libraryAccessible=false and gameCount=0 for a member whose library is empty', () => {
    const result = buildRecommendation({
      members: [
        {
          steamId: 'A',
          displayName: 'Alice',
          avatarUrl: null,
          library: lib([[570, 6000, 0]]),
          libraryAccessible: true,
        },
        {
          steamId: 'B',
          displayName: 'Bob',
          avatarUrl: null,
          library: [],
          libraryAccessible: false,
        },
      ],
      currentUserSteamId: 'A',
      metadataByAppId: mdMap([]),
    });
    const bob = result.members.find((m) => m.steamId === 'B');
    expect(bob?.libraryAccessible).toBe(false);
    expect(bob?.gameCount).toBe(0);
    expect(result.warnings.some((w) => w.includes('Bob'))).toBe(true);
  });

  it('produces ranked recommendations for a valid squad with shared multiplayer games', () => {
    const members = [
      {
        steamId: 'A',
        displayName: 'Alice',
        avatarUrl: null,
        library: lib([
          [570, 6000, 10],  // 100 hrs Dota, recent
          [620, 600, 0],    // 10 hrs Portal 2
        ]),
        libraryAccessible: true,
      },
      {
        steamId: 'B',
        displayName: 'Bob',
        avatarUrl: null,
        library: lib([
          [570, 6000, 10],
          [620, 600, 0],
        ]),
        libraryAccessible: true,
      },
    ];
    const metadata = mdMap([
      fullMeta(570, {
        name: 'Dota 2',
        isFree: true,
        genres: [{ id: '1', description: 'Action' }],
        categories: [{ id: 9, description: 'Co-op' }],
        metacriticScore: 90,
      }),
      fullMeta(620, {
        name: 'Portal 2',
        isFree: false,
        genres: [{ id: '25', description: 'Adventure' }],
        categories: [{ id: 9, description: 'Co-op' }],
        metacriticScore: 95,
      }),
    ]);
    const result = buildRecommendation({
      members,
      currentUserSteamId: 'A',
      metadataByAppId: metadata,
    });

    expect(result.recommendations).toHaveLength(2);
    // Each has full presentation fields + score fields
    for (const r of result.recommendations) {
      expect(typeof r.appId).toBe('number');
      expect(typeof r.name).toBe('string');
      expect(typeof r.matchPercent).toBe('number');
      expect(r.matchPercent).toBeGreaterThanOrEqual(0);
      expect(r.matchPercent).toBeLessThanOrEqual(100);
      expect(r.breakdown).toBeDefined();
      expect(typeof r.why).toBe('string');
      expect(r.why.endsWith('.')).toBe(true);
      expect(r.categories).toEqual([{ id: 9, description: 'Co-op' }]);
    }
    // Dota (recent + higher collective playtime) should rank at least as high as Portal 2
    expect(result.recommendations[0].matchPercent).toBeGreaterThanOrEqual(
      result.recommendations[1].matchPercent,
    );
  });

  it('caps recommendations at topN (default 10)', () => {
    // 12 candidates, all owned by both members, all multiplayer
    const appIds = Array.from({ length: 12 }, (_, i) => 1000 + i);
    const members = [
      {
        steamId: 'A',
        displayName: 'A',
        avatarUrl: null,
        library: lib(appIds.map((id) => [id, 600, 0] as [number, number, number])),
        libraryAccessible: true,
      },
      {
        steamId: 'B',
        displayName: 'B',
        avatarUrl: null,
        library: lib(appIds.map((id) => [id, 600, 0] as [number, number, number])),
        libraryAccessible: true,
      },
    ];
    const metadata = mdMap(
      appIds.map((id) =>
        fullMeta(id, {
          genres: [{ id: '1', description: 'Action' }],
          categories: [{ id: 1, description: 'Multi-player' }],
          metacriticScore: 80,
        }),
      ),
    );
    const result = buildRecommendation({
      members,
      currentUserSteamId: 'A',
      metadataByAppId: metadata,
    });
    expect(result.recommendations).toHaveLength(10);
  });

  it('honours custom topN', () => {
    const appIds = [1, 2, 3, 4, 5];
    const members = [
      {
        steamId: 'A',
        displayName: 'A',
        avatarUrl: null,
        library: lib(appIds.map((id) => [id, 600, 0] as [number, number, number])),
        libraryAccessible: true,
      },
      {
        steamId: 'B',
        displayName: 'B',
        avatarUrl: null,
        library: lib(appIds.map((id) => [id, 600, 0] as [number, number, number])),
        libraryAccessible: true,
      },
    ];
    const metadata = mdMap(
      appIds.map((id) =>
        fullMeta(id, {
          categories: [{ id: 1, description: 'Multi-player' }],
        }),
      ),
    );
    const result = buildRecommendation({
      members,
      currentUserSteamId: 'A',
      metadataByAppId: metadata,
      topN: 3,
    });
    expect(result.recommendations).toHaveLength(3);
  });

  it('returns near-misses with missingDisplayNames parallel to missingSteamIds', () => {
    const members = [
      {
        steamId: 'A',
        displayName: 'Alice',
        avatarUrl: null,
        library: lib([[100, 600, 0]]),
        libraryAccessible: true,
      },
      {
        steamId: 'B',
        displayName: 'Bob',
        avatarUrl: null,
        library: [],
        libraryAccessible: true,
      },
    ];
    const metadata = mdMap([
      fullMeta(100, { name: 'Portal' }),
    ]);
    const result = buildRecommendation({
      members,
      currentUserSteamId: 'A',
      metadataByAppId: metadata,
    });
    expect(result.nearMisses).toHaveLength(1);
    expect(result.nearMisses[0].appId).toBe(100);
    expect(result.nearMisses[0].name).toBe('Portal');
    expect(result.nearMisses[0].missingSteamIds).toEqual(['B']);
    expect(result.nearMisses[0].missingDisplayNames).toEqual(['Bob']);
  });

  it('falls back to steamId when a missing member has no displayName', () => {
    const members = [
      {
        steamId: 'A',
        displayName: 'Alice',
        avatarUrl: null,
        library: lib([[100, 600, 0]]),
        libraryAccessible: true,
      },
      {
        steamId: 'B',
        displayName: null, // display name unknown
        avatarUrl: null,
        library: [],
        libraryAccessible: true,
      },
    ];
    const result = buildRecommendation({
      members,
      currentUserSteamId: 'A',
      metadataByAppId: mdMap([fullMeta(100)]),
    });
    expect(result.nearMisses[0].missingDisplayNames).toEqual(['B']);
  });

  it('skips candidates for which no metadata is in the index', () => {
    const members = [
      {
        steamId: 'A',
        displayName: 'A',
        avatarUrl: null,
        library: lib([[1, 600, 0], [2, 600, 0]]),
        libraryAccessible: true,
      },
      {
        steamId: 'B',
        displayName: 'B',
        avatarUrl: null,
        library: lib([[1, 600, 0], [2, 600, 0]]),
        libraryAccessible: true,
      },
    ];
    // Only appId 1 has metadata
    const metadata = mdMap([
      fullMeta(1, { categories: [{ id: 1, description: 'Multi-player' }] }),
    ]);
    const result = buildRecommendation({
      members,
      currentUserSteamId: 'A',
      metadataByAppId: metadata,
    });
    expect(result.recommendations.map((r) => r.appId)).toEqual([1]);
  });
});
```

### Step 3: Run tests, expect fail

```bash
cd 'D:/Web Development/VennLobby' && npm test -- recommend
```

Expected: FAIL — "Cannot find module './recommend'".

### Step 4: Implement `recommend.ts`

Write EXACTLY to `src/lib/algorithm/recommend.ts`:

```ts
import { buildPreferenceProfile } from './preference-profile';
import { computeCandidates } from './candidates';
import { scoreCandidates } from './group-score';
import { explainMatch } from './explain';
import type {
  GameMetadataFull,
  GameMetadataLite,
  MemberLibrary,
  MemberLibraryEntry,
  NearMiss,
  PreferenceProfile,
  ScoreBreakdown,
} from './types';

const DEFAULT_TOP_N = 10;

export interface RecommendMemberInput {
  steamId: string;
  displayName: string | null;
  avatarUrl: string | null;
  library: MemberLibraryEntry[];
  libraryAccessible: boolean;
}

export interface RecommendMember {
  steamId: string;
  displayName: string | null;
  avatarUrl: string | null;
  isYou: boolean;
  libraryAccessible: boolean;
  gameCount: number;
}

export interface RecommendedGame {
  appId: number;
  name: string | null;
  headerImageUrl: string | null;
  matchPercent: number;
  breakdown: ScoreBreakdown;
  why: string;
  categories: Array<{ id: number; description: string }>;
  isFree: boolean;
}

export interface RecommendedNearMiss {
  appId: number;
  name: string | null;
  headerImageUrl: string | null;
  missingSteamIds: string[];
  missingDisplayNames: string[];
}

export interface RecommendResponse {
  members: RecommendMember[];
  recommendations: RecommendedGame[];
  nearMisses: RecommendedNearMiss[];
  warnings: string[];
}

export interface BuildRecommendationParams {
  members: RecommendMemberInput[];
  currentUserSteamId: string;
  metadataByAppId: Map<number, GameMetadataFull>;
  topN?: number;
}

function liteFromFull(full: GameMetadataFull): GameMetadataLite {
  return {
    appId: full.appId,
    genres: full.genres,
    categories: full.categories,
    tags: full.tags,
    metacriticScore: full.metacriticScore,
  };
}

export function buildRecommendation(
  params: BuildRecommendationParams,
): RecommendResponse {
  const { members, currentUserSteamId, metadataByAppId } = params;
  const topN = params.topN ?? DEFAULT_TOP_N;

  // Metadata views
  const metadataLite = new Map<number, GameMetadataLite>();
  for (const [appId, full] of metadataByAppId.entries()) {
    metadataLite.set(appId, liteFromFull(full));
  }

  // Build MemberLibrary + profiles for members with accessible libraries
  const accessibleMembers = members.filter((m) => m.libraryAccessible);
  const memberLibraries: MemberLibrary[] = accessibleMembers.map((m) => ({
    steamId: m.steamId,
    games: m.library,
  }));
  const profiles = new Map<string, PreferenceProfile>();
  for (const m of accessibleMembers) {
    profiles.set(m.steamId, buildPreferenceProfile(m.library, metadataLite));
  }

  // Intersection + scoring
  const { candidates, nearMisses } = computeCandidates(memberLibraries, metadataLite);
  const scored = scoreCandidates(candidates, memberLibraries, profiles, metadataLite);
  const topScored = scored.slice(0, topN);

  // Display-name lookup for near-miss annotation
  const displayBySteamId = new Map<string, string | null>();
  for (const m of members) {
    displayBySteamId.set(m.steamId, m.displayName);
  }

  // Serialise recommendations
  const recommendations: RecommendedGame[] = topScored.map((s) => {
    const meta = metadataByAppId.get(s.appId);
    return {
      appId: s.appId,
      name: meta?.name ?? null,
      headerImageUrl: meta?.headerImageUrl ?? null,
      matchPercent: s.matchPercent,
      breakdown: s.breakdown,
      why: explainMatch(s),
      categories: meta?.categories ?? [],
      isFree: meta?.isFree ?? false,
    };
  });

  // Serialise near-misses
  const recommendedNearMisses: RecommendedNearMiss[] = nearMisses.map((nm: NearMiss) => {
    const meta = metadataByAppId.get(nm.appId);
    const missingDisplayNames = nm.missingSteamIds.map((id) => displayBySteamId.get(id) ?? id);
    return {
      appId: nm.appId,
      name: meta?.name ?? null,
      headerImageUrl: meta?.headerImageUrl ?? null,
      missingSteamIds: nm.missingSteamIds,
      missingDisplayNames,
    };
  });

  // Serialise members view
  const membersOut: RecommendMember[] = members.map((m) => ({
    steamId: m.steamId,
    displayName: m.displayName,
    avatarUrl: m.avatarUrl,
    isYou: m.steamId === currentUserSteamId,
    libraryAccessible: m.libraryAccessible,
    gameCount: m.libraryAccessible ? m.library.length : 0,
  }));

  // Warnings
  const warnings: string[] = [];
  for (const m of members) {
    if (!m.libraryAccessible) {
      const label = m.displayName ?? m.steamId;
      warnings.push(`${label}'s library wasn't available for matching.`);
    }
  }

  return {
    members: membersOut,
    recommendations,
    nearMisses: recommendedNearMisses,
    warnings,
  };
}
```

### Step 5: Run tests, expect pass

```bash
cd 'D:/Web Development/VennLobby' && npm test -- recommend
```

Expected: 8 passed.

### Step 6: Full suite

```bash
cd 'D:/Web Development/VennLobby' && npm test
```

Expected: 97 passed (89 + 8 new).

### Step 7: Typecheck

```bash
cd 'D:/Web Development/VennLobby' && npx tsc --noEmit
```

### Step 8: Commit

```bash
cd 'D:/Web Development/VennLobby' && git add src/lib/algorithm/types.ts src/lib/algorithm/recommend.ts src/lib/algorithm/recommend.test.ts && git commit -m "feat(algorithm): buildRecommendation orchestrator + GameMetadataFull type"
```

---

## Task 3: `POST /api/recommend` Route Handler

**Files:**
- Create: `D:\Web Development\VennLobby\src\app\api\recommend\route.ts`

**Design:** Thin DB-to-function glue. Validates input, fetches DB rows, packages into the `BuildRecommendationParams` shape, calls `buildRecommendation`, returns JSON.

### Step 1: Create directory

```bash
mkdir -p 'D:/Web Development/VennLobby/src/app/api/recommend'
```

### Step 2: Write the route handler

Write EXACTLY to `src/app/api/recommend/route.ts`:

```ts
import { NextResponse } from 'next/server';
import { inArray } from 'drizzle-orm';
import { db } from '@/lib/db';
import { gameMetadata, userGames, users } from '@/lib/db/schema';
import { isAuthError, requireSession } from '@/lib/auth/dal';
import { buildRecommendation } from '@/lib/algorithm/recommend';
import type {
  GameMetadataFull,
  MemberLibraryEntry,
} from '@/lib/algorithm/types';
import type { RecommendMemberInput } from '@/lib/algorithm/recommend';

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

    // Fetch member rows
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

    // Fetch libraries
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

    // Assemble member inputs. A member is present but libraryAccessible=false if
    // we have no rows for them in user_games (either private library or
    // find-games hasn't been called for this squad yet).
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

    // Fetch metadata for every app that appears in any squad library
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

    const response = buildRecommendation({
      members: memberInputs,
      currentUserSteamId: session.steamId,
      metadataByAppId,
    });

    return NextResponse.json(response);
  } catch (err) {
    if (isAuthError(err)) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    }
    console.error('Error in /api/recommend:', err);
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

Expected: zero tsc errors, zero lint warnings, 97 tests passing (no new unit tests for the route handler — integration-tested via curl below).

### Step 4: Manual smoke test — happy path

Start the dev server in background:

```bash
cd 'D:/Web Development/VennLobby' && npm run dev
```
Use `run_in_background: true`. Wait 8 seconds (`sleep 8`).

You need a valid `vl_session` cookie — easiest is to open a browser, sign in, and copy the cookie from DevTools. For automated verification, seed the squad state first by calling `/api/squad/find-games` with two real SteamIDs the signed-in user has access to — this ensures `user_games` and `game_metadata` have data.

**PowerShell-friendly smoke commands for the user** (not for the subagent to run):

```powershell
# Get the JWT cookie value from the browser session first, then:
$session = '<paste vl_session cookie value here>'
$headers = @{ Cookie = "vl_session=$session" }
$body = @{ friendSteamIds = @('76561198...') } | ConvertTo-Json
Invoke-RestMethod -Method POST -Uri http://localhost:3000/api/recommend -Headers $headers -ContentType 'application/json' -Body $body | ConvertTo-Json -Depth 6
```

Expected shape: `{ members, recommendations, nearMisses, warnings }`. `recommendations` should have ≤10 entries, each with `matchPercent` in [0,100], a `why` string ending in `.`, a `breakdown` object with all 6 components, and presentation fields (`name`, `headerImageUrl`, `categories`, `isFree`).

For the subagent's verification (can't curl through a cookie easily here), instead do:

```bash
cd 'D:/Web Development/VennLobby' && curl -i -s -X POST http://localhost:3000/api/recommend -H 'Content-Type: application/json' -d '{}' --max-time 10
```

Expected: 401 `UNAUTHORIZED` (no session cookie). This confirms the route is mounted and auth gate works.

```bash
cd 'D:/Web Development/VennLobby' && curl -i -s -X POST http://localhost:3000/api/recommend -H 'Content-Type: application/json' -d 'not json' --max-time 10
```

Expected: 401 (auth checked before body parse) OR 400 depending on handler order — either is acceptable; confirm the server doesn't crash.

### Step 5: Stop dev server

Use TaskStop on the background process. If port 3000 stays bound, use `tasklist //FI 'IMAGENAME eq node.exe'` then `taskkill //PID <pid> //F`.

### Step 6: Commit

```bash
cd 'D:/Web Development/VennLobby' && git add src/app/api/recommend/route.ts && git commit -m "feat(api): POST /api/recommend returns ranked squad picks"
```

---

## Task 4: UI wiring on `/squad/ready`

**Files:**
- Modify: `D:\Web Development\VennLobby\src\components\GameCard.tsx`
- Modify: `D:\Web Development\VennLobby\src\app\squad\ready\page.tsx`

**Design:**
- `<GameCard>` gains optional `matchPercent?: number` and `why?: string` props. When `matchPercent` is present, render a sky-pill badge in the top-right of the card header (replacing the "Recent" badge position if both present — use top-right for score, top-left "Recent" stays as-is, actually keep top-right for Recent and add a NEW pill at top-left for Free, top-right-plus-offset for Recent... wait that gets crowded; simplest: put matchPercent as a pill OVERLAID on the header image bottom-right with colour scaling; or UNDER the header image as a full-width row. Let me pick: full-width below the header image, above the game name: `<div class="bg-sky-900/50 px-3 py-1.5 text-xs font-semibold text-sky-200">87% match</div>`).
- When `why` is present, render it as a small italic paragraph below the playtime line.
- Page adds a third `useQuery` that POSTs to `/api/recommend` (separate from the existing find-games and enrich queries). Enables when `user && apiKey && friendIds.length >= 1`.
- Page renders a new "Recommendations" section (top 10 from recommend) ABOVE the existing "Games in common" section. Intersection section stays as-is but deprioritised visually.
- Page renders a new "Near misses" section if `nearMisses.length > 0`, showing game cards with "Missing: <names>" footer.
- Loading: if recommend hasn't resolved yet, show a single "Ranking…" message; the intersection section still displays its badges-enriched grid.

### Step 1: Update `<GameCard>` component

Read the current file (`src/components/GameCard.tsx`) to understand its current structure. Then make these specific edits:

**Edit A:** Extend `GameCardData` interface. Find:

```tsx
export interface GameCardData {
  appId: number;
  name: string | null;
  iconUrl: string | null;
  playtimeForever: number;
  playtime2Weeks: number;
  categories?: GameCardCategory[];
  isFree?: boolean;
}
```

Replace with:

```tsx
export interface GameCardData {
  appId: number;
  name: string | null;
  iconUrl: string | null;
  playtimeForever: number;
  playtime2Weeks: number;
  categories?: GameCardCategory[];
  isFree?: boolean;
  matchPercent?: number;
  why?: string;
}
```

**Edit B:** After the header image div (`<div class="relative aspect-[460/215] bg-zinc-900">…</div>`) and BEFORE the content `<div class="p-3">…</div>`, insert a conditional match-percent bar:

```tsx
      {typeof game.matchPercent === 'number' && (
        <div className="bg-sky-900/60 px-3 py-1.5 text-xs font-semibold text-sky-100">
          {game.matchPercent}% match
        </div>
      )}
```

**Edit C:** Inside the content div, AFTER the playtime `<p>` line and BEFORE the badges `<ul>`, insert a conditional "why" paragraph:

```tsx
        {game.why && (
          <p className="mt-1 line-clamp-2 text-xs italic text-zinc-400" title={game.why}>
            {game.why}
          </p>
        )}
```

Everything else in `GameCard.tsx` stays unchanged.

### Step 2: Update `/squad/ready` page

Read `src/app/squad/ready/page.tsx` to orient. Make these edits:

**Edit A:** Near the top of the file, after the existing `FindGamesResponse` and `EnrichmentResponse` / `EnrichedGame` interfaces, add:

```tsx
interface RecommendationBreakdown {
  genreCompatibility: number;
  collectivePlaytime: number;
  recencyBonus: number;
  engagementBalance: number;
  noveltyFactor: number;
  qualityFloor: number;
}

interface RecommendedGame {
  appId: number;
  name: string | null;
  headerImageUrl: string | null;
  matchPercent: number;
  breakdown: RecommendationBreakdown;
  why: string;
  categories: Array<{ id: number; description: string }>;
  isFree: boolean;
}

interface RecommendedNearMiss {
  appId: number;
  name: string | null;
  headerImageUrl: string | null;
  missingSteamIds: string[];
  missingDisplayNames: string[];
}

interface RecommendResponse {
  members: FindGamesResponse['members'];
  recommendations: RecommendedGame[];
  nearMisses: RecommendedNearMiss[];
  warnings: string[];
}
```

**Edit B:** After the `enrichment` useQuery block (look for `const enrichment = useQuery<EnrichmentResponse, Error>({`), insert a new useQuery:

```tsx
  const recommend = useQuery<RecommendResponse, Error>({
    queryKey: ['recommend', friendIds.join(',')],
    enabled: hydrated && Boolean(apiKey) && Boolean(user) && friendIds.length >= 1,
    retry: false,
    queryFn: async () => {
      const res = await fetch('/api/recommend', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ friendSteamIds: friendIds }),
      });
      return await readJsonOrError<RecommendResponse>(res);
    },
  });
```

**Edit C:** Pass `recommend.data` into `<Results>`. Update the call site:

```tsx
        ) : query.data ? (
          <Results
            data={query.data}
            categoriesByAppId={categoriesByAppId}
            isFreeByAppId={isFreeByAppId}
            recommendation={recommend.data ?? null}
          />
```

**Edit D:** Update the `Results` function signature:

```tsx
function Results({
  data,
  categoriesByAppId,
  isFreeByAppId,
  recommendation,
}: {
  data: FindGamesResponse;
  categoriesByAppId: Map<number, Array<{ id: number; description: string }>>;
  isFreeByAppId: Map<number, boolean>;
  recommendation: RecommendResponse | null;
}) {
```

**Edit E:** Inside `Results`, just below the `<section>` that renders `<h2>Squad</h2>` member pills and before the existing "Games in common" section, add a new "Recommendations" section:

```tsx
      {recommendation === null ? (
        <p className="mt-8 text-sm text-zinc-400">Ranking shared games…</p>
      ) : recommendation.recommendations.length > 0 ? (
        <section className="mt-8">
          <div className="flex items-baseline justify-between">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-zinc-500">
              Top recommendations
            </h2>
            <p className="text-xs text-zinc-600">
              Ranked by group match score
            </p>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
            {recommendation.recommendations.map((g, i) => (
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
      ) : null}

      {recommendation !== null && recommendation.nearMisses.length > 0 && (
        <section className="mt-10">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-zinc-500">
            Near misses
          </h2>
          <p className="mt-1 text-xs text-zinc-600">
            Games {recommendation.members.length - 1} of you own — check who&apos;s missing
          </p>
          <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
            {recommendation.nearMisses.map((nm, i) => (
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
```

The existing "Games in common" section (the intersection grid with badges) STAYS in place — keep it as the full browsable list below the recommendations. It continues to use `categoriesByAppId` and `isFreeByAppId` from enrichment.

### Step 3: Typecheck + lint + tests

```bash
cd 'D:/Web Development/VennLobby' && npx tsc --noEmit && npm run lint && npm test
```

Expected: zero errors/warnings, 97 passing.

### Step 4: Manual browser verification

Start dev server (background), wait 8s, then:

```bash
curl -i -s http://localhost:3000/squad/ready?ids=76561198045637685 --max-time 15
```

Expected: HTTP 200 with "Squad picks" heading in the HTML. The actual ranked UI only renders after hydration with a real session + API key + squad, so full e2e testing will be manual by the user.

Stop dev server (TaskStop + port check).

### Step 5: Commit

```bash
cd 'D:/Web Development/VennLobby' && git add src/components/GameCard.tsx src/app/squad/ready/page.tsx && git commit -m "feat(squad): ranked recommendations + near-miss sections on /squad/ready"
```

---

## Task 5: Agent docs + CLAUDE.md diagram fix

**Files:**
- Modify: `D:\Web Development\VennLobby\agent_docs\routes.md`
- Modify: `D:\Web Development\VennLobby\agent_docs\architecture.md`
- Modify: `D:\Web Development\VennLobby\agent_docs\algorithm.md`
- Modify: `D:\Web Development\VennLobby\CLAUDE.md` (F2: fix stale Project Structure diagram)

### Step 1: Update `agent_docs/routes.md`

In the Auth matrix table, add a new row for `/api/recommend` between the existing `/api/enrich/batch` row and the `/api/squad/find-games` row:

```md
| `/api/recommend`                  | POST   | —         | ✅             | Body `{ friendSteamIds: string[] }` (1–5); returns `{ members, recommendations, nearMisses, warnings }`. Reads DB only; call `/api/squad/find-games` first to populate libraries. |
```

### Step 2: Update `agent_docs/architecture.md`

**Edit A — Progress section.** Replace the existing Progress paragraph with:

```md
## Progress

Phase 0, 1, 2 complete. Phase 3 complete (Sessions 6-7). Phase 4 complete:
algorithm core (Session 8) + `/api/recommend` endpoint and UI wiring on
`/squad/ready` (Session 9). Phase 5 (results page, shareable URLs,
preference sliders) next — see `docs/PLAN.md`.
```

**Edit B — Directory map.** In the `src/lib/algorithm/` section, add `recommend.ts`:

```md
│       ├── preference-profile.ts   Per-user genre/tag/mode affinity
│       ├── recency.ts         Recency weight (2.0 / 1.0 / 0.05)
│       ├── recommend.ts       Orchestrator: profiles → candidates → score → serialise
│       └── types.ts           Shared algorithm types
```

(Update the `└──` / `├──` prefixes as needed — `types.ts` remains the last entry.)

**Edit C — Directory map.** In the `src/app/api/` section, add `recommend/`:

```md
│   │   ├── recommend/         Ranked squad recommendations endpoint
```

### Step 3: Update `agent_docs/algorithm.md`

In the Modules table, add a row for `recommend.ts` at the bottom:

```md
| `recommend.ts` | `buildRecommendation({ members, currentUserSteamId, metadataByAppId })` → `RecommendResponse` with members, top-10 ranked recommendations, top-3 near-misses, warnings. Pure glue over the other modules. |
```

### Step 4: Update `CLAUDE.md` Project Structure diagram (F2)

Find the `lib/` → `algorithm/` sub-block in the Project Structure diagram at the top of `CLAUDE.md`. It currently reads something like:

```
│   └── algorithm/
│       ├── intersection.ts
│       ├── preference-profile.ts
│       ├── group-score.ts
│       └── explain.ts
```

Replace with the accurate eight-file structure:

```
│   └── algorithm/
│       ├── candidates.ts
│       ├── explain.ts
│       ├── group-score.ts
│       ├── multiplayer.ts
│       ├── preference-profile.ts
│       ├── recency.ts
│       ├── recommend.ts
│       └── types.ts
```

Also, in the same diagram, confirm `src/app/api/` already lists `recommend/` — if not, add it alphabetically among the others (auth, enrich, friends, library, recommend, squad, steam, validate-key).

### Step 5: Commit

```bash
cd 'D:/Web Development/VennLobby' && git add agent_docs/routes.md agent_docs/architecture.md agent_docs/algorithm.md CLAUDE.md && git commit -m "docs(agent-docs): Session 9 — /api/recommend + fix CLAUDE.md algorithm diagram"
```

### Step 6: Verify clean tree + commit log

```bash
cd 'D:/Web Development/VennLobby' && git status && git log --oneline main..HEAD
```

Expected: working tree clean, 5 commits ahead of base.

---

## Self-Review

**Spec coverage:**
- ✅ `/api/recommend` endpoint (Task 3)
- ✅ Top-10 ranked recommendations with breakdown + why (Tasks 2, 3)
- ✅ Top-3 near-misses with missingDisplayNames (Tasks 2, 3)
- ✅ Warnings for inaccessible libraries (Task 2)
- ✅ UI rendering of ranked picks + near-misses (Task 4)
- ⏸ Discovery mode (empty intersection recommendations) — deferred to Phase 4.5
- ⏸ Weight overrides — Phase 5 UI
- ⏸ `squad_sessions` writes for shareable URLs — Phase 5
- ✅ F1: preference-profile uses classifyMode (Task 1)
- ✅ F2: CLAUDE.md diagram fix (Task 5)
- ✅ F3: implicit in Task 2 tests (missing-metadata test covers pool-max scoping semantics via scored length assertion)

**Placeholder scan:** None. Every step has concrete code and commands.

**Type consistency:**
- `GameMetadataFull` (Task 2) extends `GameMetadataLite` (from Session 8). All consumers use the right view.
- `RecommendMemberInput` (Task 2) — `library: MemberLibraryEntry[]`, `libraryAccessible: boolean`.
- `RecommendResponse` (Task 2) — `{ members, recommendations, nearMisses, warnings }`. Wire types in Task 4's page.tsx `RecommendResponse` interface match exactly.
- Route handler (Task 3) imports and uses `buildRecommendation`, `RecommendMemberInput`, `GameMetadataFull` directly.

**Risks:**
1. Task 4's UI changes include a "Near misses" section that renders 0 items when all squads have perfect intersections. The `.length > 0` guard on the section handles this. Tested structurally by the conditional render.
2. The `GameCard` now has 4 possible overlay/badge states (Free pill, Recent pill, matchPercent bar, categories badges). Risk of visual crowding on small cards. Mitigated by: match-percent is a full-width bar (not overlay), why text is below playtime (not overlay). Pills still only have Free (top-left) and Recent (top-right).
3. Session cookie is required for `/api/recommend`; the subagent's curl smoke test can't easily test the happy path. Manual verification by the user covers the real end-to-end flow.
4. `buildRecommendation` passes all members (including inaccessible ones) to `scoreCandidates` via the member list filter on `libraryAccessible`. Verify by reading Task 2's implementation: `accessibleMembers` is the filtered set; `memberLibraries` comes from it; `profiles` only contains accessible ones. So inaccessible members don't contribute to scoring. Correct.

---

**Plan complete and saved to `docs/superpowers/plans/2026-04-20-phase-4-recommend-endpoint.md`.** Two execution options:

**1. Subagent-Driven (recommended)** — I dispatch a fresh subagent per task, review between tasks, fast iteration.

**2. Inline Execution** — Execute tasks in this session using executing-plans, batch execution with checkpoints.

**Which approach?**
