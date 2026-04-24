# Discovery Mode Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When a squad's shared multiplayer library is thin (<10 candidates), surface a "Games to try together" section with games no squad member currently owns, ranked by collective taste fit (aggregate genre/tag affinity + Metacritic quality floor).

**Architecture:** Three new pure helpers under `src/lib/algorithm/`: `aggregate-profile.ts` (mean of per-user `PreferenceProfile`s, renormalised), and `discovery.ts` (candidate selection from the `game_metadata` cache + simplified 2-component scoring). `buildRecommendation()` orchestrates both — adds a `discovery: DiscoveredGame[]` field to `RecommendResponse` populated only when intersection is thin. `recommend-service.ts` does an extra DB read for the broader metadata pool, gated on the same threshold so the common case incurs no extra load. The UI renders an extra section on both `/squad/ready` and `/results/:sessionId`. Storage piggybacks on the existing `squad_sessions.results` JSONB column — type is already `$type<RecommendResponse>()`, so extending `RecommendResponse` propagates automatically.

**Tech Stack:** Next.js 16, React 19, Drizzle ORM 0.45, vitest, TypeScript strict. No new dependencies.

---

## Scope notes

- **Trigger:** `if (candidates.length < 10)` — measured *after* multiplayer filtering. Even a squad with 8 multiplayer-only shared games gets discovery picks. Squads with 10+ never see this section.
- **Backwards compat:** Existing sessions in `squad_sessions` won't have a `discovery` field. Both the algorithm types and the UI must handle `discovery` as optional/possibly-undefined-on-read.
- **Top N for discovery:** 6. Less than the main 10 — these are speculative recommendations, not bankable group picks.
- **Why a simpler scoring formula:** four of the six existing components depend on play-history signals (collective playtime, recency, engagement balance, novelty). For a game nobody owns, three of those are zero and one is trivially 1.0 — the math reduces to "genre fit × 0.45 + quality × 0.10 + 0.30 baseline noise". Reducing to **0.7 × genre/tag fit + 0.3 × quality floor** keeps the dynamic range honest (0–100 instead of 30–75) and the displayed `matchPercent` more interpretable.

## File Structure

**New:**
- `src/lib/algorithm/aggregate-profile.ts` — `buildAggregateProfile(profiles): PreferenceProfile` and one exported helper `meanRecord` (also exported for testing).
- `src/lib/algorithm/aggregate-profile.test.ts`
- `src/lib/algorithm/discovery.ts` — `selectDiscoveryCandidates(metadata, ownedAppIds): GameMetadataLite[]`, `scoreDiscoveryCandidates(candidates, aggProfile, weights?): DiscoveredGameScored[]`, `DEFAULT_DISCOVERY_WEIGHTS`. The scored shape is internal; `buildRecommendation` enriches into the public `DiscoveredGame`.
- `src/lib/algorithm/discovery.test.ts`

**Modified:**
- `src/lib/algorithm/types.ts` — add `DiscoveryScoreBreakdown`, `DiscoveryWeights`, `DiscoveredGameScored` (algorithm-level scored shape with breakdown).
- `src/lib/algorithm/recommend.ts` — extend `RecommendResponse` with `discovery: DiscoveredGame[]`; extend `BuildRecommendationParams` with `discoveryMetadata?: Map<number, GameMetadataFull>`; orchestrate discovery branch.
- `src/lib/recommend-service.ts` — when intersection thin, fetch broader metadata pool and pass through.
- `src/app/squad/ready/page.tsx` — extend `RecommendResponse` interface (client-side mirror) with `discovery`; render the new section.
- `src/app/results/[sessionId]/page.tsx` — render the new section.
- `agent_docs/algorithm.md`, `agent_docs/architecture.md`, `CLAUDE.md` — docs.

---

## Task 1: `buildAggregateProfile` helper (TDD)

**Files:**
- Create: `src/lib/algorithm/aggregate-profile.ts`
- Create: `src/lib/algorithm/aggregate-profile.test.ts`

- [ ] **Step 1: Write failing tests**

Create `src/lib/algorithm/aggregate-profile.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { buildAggregateProfile } from './aggregate-profile';
import type { PreferenceProfile } from './types';

function profile(p: Partial<PreferenceProfile> = {}): PreferenceProfile {
  return {
    genreAffinity: {},
    tagAffinity: {},
    multiplayerMode: { coop: 0, pvp: 0, mmo: 0 },
    ...p,
  };
}

describe('buildAggregateProfile', () => {
  it('returns an empty profile when given no profiles', () => {
    const out = buildAggregateProfile([]);
    expect(out.genreAffinity).toEqual({});
    expect(out.tagAffinity).toEqual({});
    expect(out.multiplayerMode).toEqual({ coop: 0, pvp: 0, mmo: 0 });
  });

  it('returns the single profile renormalised when given one', () => {
    const p = profile({
      genreAffinity: { Action: 0.6, RPG: 0.4 },
      tagAffinity: { 'Co-op': 1 },
      multiplayerMode: { coop: 1, pvp: 0, mmo: 0 },
    });
    const out = buildAggregateProfile([p]);
    expect(out.genreAffinity).toEqual({ Action: 0.6, RPG: 0.4 });
    expect(out.tagAffinity).toEqual({ 'Co-op': 1 });
    expect(out.multiplayerMode).toEqual({ coop: 1, pvp: 0, mmo: 0 });
  });

  it('averages disjoint genre keys and renormalises', () => {
    const a = profile({ genreAffinity: { Action: 1 } });
    const b = profile({ genreAffinity: { RPG: 1 } });
    const out = buildAggregateProfile([a, b]);
    // Mean of {Action:1, RPG:0} and {Action:0, RPG:1} = {Action:0.5, RPG:0.5}.
    // Sum = 1.0 → renormalise is a no-op.
    expect(out.genreAffinity.Action).toBeCloseTo(0.5);
    expect(out.genreAffinity.RPG).toBeCloseTo(0.5);
  });

  it('averages overlapping keys', () => {
    const a = profile({ genreAffinity: { Action: 0.8, RPG: 0.2 } });
    const b = profile({ genreAffinity: { Action: 0.4, RPG: 0.6 } });
    const out = buildAggregateProfile([a, b]);
    expect(out.genreAffinity.Action).toBeCloseTo(0.6);
    expect(out.genreAffinity.RPG).toBeCloseTo(0.4);
  });

  it('skips users with empty genre profiles for renormalisation', () => {
    const a = profile({ genreAffinity: { Action: 1 } });
    const b = profile({ genreAffinity: {} });
    const out = buildAggregateProfile([a, b]);
    // Mean is {Action: 0.5}, sum=0.5, renormalised = {Action: 1}.
    expect(out.genreAffinity.Action).toBeCloseTo(1);
  });

  it('renormalises tag affinity independently of genre affinity', () => {
    const a = profile({
      genreAffinity: { Action: 1 },
      tagAffinity: { 'Open World': 0.5, FPS: 0.5 },
    });
    const out = buildAggregateProfile([a]);
    expect(out.tagAffinity['Open World']).toBeCloseTo(0.5);
    expect(out.tagAffinity.FPS).toBeCloseTo(0.5);
  });

  it('averages multiplayerMode element-wise without renormalising', () => {
    const a = profile({ multiplayerMode: { coop: 1, pvp: 0, mmo: 0 } });
    const b = profile({ multiplayerMode: { coop: 0, pvp: 1, mmo: 0 } });
    const out = buildAggregateProfile([a, b]);
    expect(out.multiplayerMode.coop).toBeCloseTo(0.5);
    expect(out.multiplayerMode.pvp).toBeCloseTo(0.5);
    expect(out.multiplayerMode.mmo).toBe(0);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run src/lib/algorithm/aggregate-profile.test.ts`
Expected: FAIL with "Cannot find module './aggregate-profile'".

- [ ] **Step 3: Implement helper**

Create `src/lib/algorithm/aggregate-profile.ts`:

```ts
import type { PreferenceProfile } from './types';

function meanRecord(records: Record<string, number>[]): Record<string, number> {
  if (records.length === 0) return {};
  const sums: Record<string, number> = {};
  for (const r of records) {
    for (const [k, v] of Object.entries(r)) {
      sums[k] = (sums[k] ?? 0) + v;
    }
  }
  const out: Record<string, number> = {};
  const n = records.length;
  for (const [k, v] of Object.entries(sums)) {
    out[k] = v / n;
  }
  return out;
}

function renormalise(record: Record<string, number>): Record<string, number> {
  const total = Object.values(record).reduce((s, v) => s + v, 0);
  if (total <= 0) return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(record)) {
    if (v > 0) out[k] = v / total;
  }
  return out;
}

export function buildAggregateProfile(
  profiles: PreferenceProfile[],
): PreferenceProfile {
  if (profiles.length === 0) {
    return {
      genreAffinity: {},
      tagAffinity: {},
      multiplayerMode: { coop: 0, pvp: 0, mmo: 0 },
    };
  }

  const meanGenre = meanRecord(profiles.map((p) => p.genreAffinity));
  const meanTag = meanRecord(profiles.map((p) => p.tagAffinity));

  const n = profiles.length;
  const meanCoop = profiles.reduce((s, p) => s + p.multiplayerMode.coop, 0) / n;
  const meanPvp = profiles.reduce((s, p) => s + p.multiplayerMode.pvp, 0) / n;
  const meanMmo = profiles.reduce((s, p) => s + p.multiplayerMode.mmo, 0) / n;

  return {
    genreAffinity: renormalise(meanGenre),
    tagAffinity: renormalise(meanTag),
    multiplayerMode: { coop: meanCoop, pvp: meanPvp, mmo: meanMmo },
  };
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run src/lib/algorithm/aggregate-profile.test.ts`
Expected: 7 passing tests.

- [ ] **Step 5: Commit**

```bash
git add src/lib/algorithm/aggregate-profile.ts src/lib/algorithm/aggregate-profile.test.ts
git commit -m "feat(discovery): add buildAggregateProfile helper"
```

---

## Task 2: `selectDiscoveryCandidates` helper (TDD)

**Files:**
- Create: `src/lib/algorithm/discovery.ts` (start file with this function only — Task 3 extends it)
- Create: `src/lib/algorithm/discovery.test.ts` (start file — Task 3 extends it)

- [ ] **Step 1: Write failing tests**

Create `src/lib/algorithm/discovery.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { selectDiscoveryCandidates } from './discovery';
import type { GameMetadataLite } from './types';

function meta(overrides: Partial<GameMetadataLite> & { appId: number }): GameMetadataLite {
  return {
    appId: overrides.appId,
    genres: overrides.genres ?? [],
    categories: overrides.categories ?? [],
    tags: overrides.tags ?? [],
    metacriticScore: overrides.metacriticScore ?? null,
  };
}

describe('selectDiscoveryCandidates', () => {
  it('returns an empty list when the pool is empty', () => {
    const out = selectDiscoveryCandidates(new Map(), new Set());
    expect(out).toEqual([]);
  });

  it('excludes games owned by anyone in the squad', () => {
    const pool = new Map([
      [1, meta({ appId: 1, categories: [{ id: 1, description: 'Multi-player' }] })],
      [2, meta({ appId: 2, categories: [{ id: 1, description: 'Multi-player' }] })],
      [3, meta({ appId: 3, categories: [{ id: 1, description: 'Multi-player' }] })],
    ]);
    const owned = new Set([2]);
    const out = selectDiscoveryCandidates(pool, owned);
    expect(out.map((g) => g.appId).sort()).toEqual([1, 3]);
  });

  it('excludes games without a multiplayer category', () => {
    const pool = new Map([
      [1, meta({ appId: 1, categories: [{ id: 1, description: 'Multi-player' }] })],
      [2, meta({ appId: 2, categories: [{ id: 2, description: 'Single-player' }] })],
    ]);
    const out = selectDiscoveryCandidates(pool, new Set());
    expect(out.map((g) => g.appId)).toEqual([1]);
  });

  it('treats coop and pvp categories as multiplayer', () => {
    const pool = new Map([
      [1, meta({ appId: 1, categories: [{ id: 9, description: 'Co-op' }] })],
      [2, meta({ appId: 2, categories: [{ id: 36, description: 'Online PvP' }] })],
      [3, meta({ appId: 3, categories: [{ id: 38, description: 'Online Co-op' }] })],
    ]);
    const out = selectDiscoveryCandidates(pool, new Set());
    expect(out.map((g) => g.appId).sort()).toEqual([1, 2, 3]);
  });

  it('returns empty when every multiplayer game is already owned', () => {
    const pool = new Map([
      [1, meta({ appId: 1, categories: [{ id: 1, description: 'Multi-player' }] })],
      [2, meta({ appId: 2, categories: [{ id: 9, description: 'Co-op' }] })],
    ]);
    const out = selectDiscoveryCandidates(pool, new Set([1, 2]));
    expect(out).toEqual([]);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run src/lib/algorithm/discovery.test.ts`
Expected: FAIL with "Cannot find module './discovery'".

- [ ] **Step 3: Implement helper**

Create `src/lib/algorithm/discovery.ts`:

```ts
import { isMultiplayer } from './multiplayer';
import type { GameMetadataLite } from './types';

export function selectDiscoveryCandidates(
  metadataByAppId: ReadonlyMap<number, GameMetadataLite>,
  ownedAppIds: ReadonlySet<number>,
): GameMetadataLite[] {
  const out: GameMetadataLite[] = [];
  for (const [appId, meta] of metadataByAppId.entries()) {
    if (ownedAppIds.has(appId)) continue;
    if (!isMultiplayer(meta.categories)) continue;
    out.push(meta);
  }
  return out;
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run src/lib/algorithm/discovery.test.ts`
Expected: 5 passing tests.

- [ ] **Step 5: Commit**

```bash
git add src/lib/algorithm/discovery.ts src/lib/algorithm/discovery.test.ts
git commit -m "feat(discovery): add selectDiscoveryCandidates helper"
```

---

## Task 3: `scoreDiscoveryCandidates` helper + types (TDD)

**Files:**
- Modify: `src/lib/algorithm/types.ts` — add discovery scoring types.
- Modify: `src/lib/algorithm/discovery.ts` — add scoring function.
- Modify: `src/lib/algorithm/discovery.test.ts` — add tests.

- [ ] **Step 1: Add types**

Append to `src/lib/algorithm/types.ts` (after the existing `ScoredGame` block):

```ts
export interface DiscoveryScoreBreakdown {
  genreTagFit: number;
  qualityFloor: number;
}

export interface DiscoveryWeights {
  genreTagFit: number;
  qualityFloor: number;
}

export const DEFAULT_DISCOVERY_WEIGHTS: DiscoveryWeights = {
  genreTagFit: 0.7,
  qualityFloor: 0.3,
};

export interface DiscoveredGameScored {
  appId: number;
  matchPercent: number;
  breakdown: DiscoveryScoreBreakdown;
}
```

- [ ] **Step 2: Write failing tests**

Append to `src/lib/algorithm/discovery.test.ts`:

```ts
import { scoreDiscoveryCandidates } from './discovery';
import type { PreferenceProfile } from './types';

function profile(genre: Record<string, number> = {}, tag: Record<string, number> = {}): PreferenceProfile {
  return {
    genreAffinity: genre,
    tagAffinity: tag,
    multiplayerMode: { coop: 0, pvp: 0, mmo: 0 },
  };
}

describe('scoreDiscoveryCandidates', () => {
  it('returns an empty list when given no candidates', () => {
    const out = scoreDiscoveryCandidates([], profile(), undefined);
    expect(out).toEqual([]);
  });

  it('uses DEFAULT_DISCOVERY_WEIGHTS when weights are omitted', () => {
    const candidates = [
      meta({
        appId: 1,
        genres: [{ id: '1', description: 'Action' }],
        tags: [{ name: 'Co-op', count: 100 }],
        metacriticScore: 80,
      }),
    ];
    const p = profile({ Action: 1 }, { 'Co-op': 1 });
    const out = scoreDiscoveryCandidates(candidates, p);
    // genreFit=1, tagFit=1 → genreTagFit = 1.0
    // metacritic 80 → qualityFloor = 0.8
    // total = 0.7 * 1 + 0.3 * 0.8 = 0.94 → matchPercent = 94
    expect(out[0].matchPercent).toBe(94);
    expect(out[0].breakdown.genreTagFit).toBeCloseTo(1);
    expect(out[0].breakdown.qualityFloor).toBeCloseTo(0.8);
  });

  it('defaults qualityFloor to 0.7 when metacriticScore is null', () => {
    const candidates = [
      meta({
        appId: 1,
        genres: [{ id: '1', description: 'Action' }],
        tags: [],
        metacriticScore: null,
      }),
    ];
    const p = profile({ Action: 1 });
    const out = scoreDiscoveryCandidates(candidates, p);
    // genreFit=1, tagFit=0 → genreTagFit = 0.5
    // qualityFloor = 0.7 (default)
    // total = 0.7 * 0.5 + 0.3 * 0.7 = 0.35 + 0.21 = 0.56 → 56
    expect(out[0].matchPercent).toBe(56);
    expect(out[0].breakdown.qualityFloor).toBeCloseTo(0.7);
  });

  it('ranks higher genre/tag fit above quality alone', () => {
    const candidates = [
      meta({
        appId: 1,
        genres: [{ id: '1', description: 'Action' }],
        tags: [{ name: 'Co-op', count: 1 }],
        metacriticScore: 50,
      }),
      meta({
        appId: 2,
        genres: [{ id: '2', description: 'Puzzle' }],
        tags: [],
        metacriticScore: 95,
      }),
    ];
    const p = profile({ Action: 1 }, { 'Co-op': 1 });
    const out = scoreDiscoveryCandidates(candidates, p);
    // appId 1: genreTagFit=1, quality=0.5 → 0.7+0.15=0.85
    // appId 2: genreTagFit=0, quality=0.95 → 0.0+0.285=0.285
    expect(out[0].appId).toBe(1);
    expect(out[1].appId).toBe(2);
  });

  it('considers only top 10 tags by count', () => {
    const tags = [];
    for (let i = 0; i < 15; i++) {
      tags.push({ name: `T${i}`, count: 100 - i });
    }
    const candidates = [
      meta({
        appId: 1,
        genres: [],
        tags,
        metacriticScore: null,
      }),
    ];
    // Profile only matches T11 (rank 12) — should not contribute.
    const p = profile({}, { T11: 1 });
    const out = scoreDiscoveryCandidates(candidates, p);
    // genreFit=0, tagFit=0 (T11 outside top 10) → genreTagFit = 0
    // quality default 0.7 → total = 0.21 → 21
    expect(out[0].matchPercent).toBe(21);
  });

  it('returns scores sorted descending by matchPercent', () => {
    const candidates = [
      meta({ appId: 1, metacriticScore: 50 }),
      meta({ appId: 2, metacriticScore: 90 }),
      meta({ appId: 3, metacriticScore: 70 }),
    ];
    const p = profile();
    const out = scoreDiscoveryCandidates(candidates, p);
    expect(out.map((g) => g.appId)).toEqual([2, 3, 1]);
  });

  it('honours an explicit weights override', () => {
    const candidates = [
      meta({
        appId: 1,
        genres: [{ id: '1', description: 'Action' }],
        tags: [],
        metacriticScore: 100,
      }),
    ];
    const p = profile({ Action: 1 });
    const out = scoreDiscoveryCandidates(candidates, p, {
      genreTagFit: 0,
      qualityFloor: 1,
    });
    // genreTagFit ignored, quality 1.0 → 100
    expect(out[0].matchPercent).toBe(100);
  });
});
```

- [ ] **Step 3: Implement scoring function**

Append to `src/lib/algorithm/discovery.ts` (after `selectDiscoveryCandidates`):

```ts
import {
  DEFAULT_DISCOVERY_WEIGHTS,
  type DiscoveredGameScored,
  type DiscoveryScoreBreakdown,
  type DiscoveryWeights,
  type PreferenceProfile,
} from './types';

const TOP_TAG_COUNT = 10;

function clamp01(x: number): number {
  if (!Number.isFinite(x)) return 0;
  if (x < 0) return 0;
  if (x > 1) return 1;
  return x;
}

function genreTagFit(meta: GameMetadataLite, profile: PreferenceProfile): number {
  let genre = 0;
  for (const g of meta.genres) {
    genre += profile.genreAffinity[g.description] ?? 0;
  }
  const topTags = [...meta.tags].sort((a, b) => b.count - a.count).slice(0, TOP_TAG_COUNT);
  let tag = 0;
  for (const t of topTags) {
    tag += profile.tagAffinity[t.name] ?? 0;
  }
  return clamp01(0.5 * genre + 0.5 * tag);
}

function qualityFloor(meta: GameMetadataLite): number {
  const base = meta.metacriticScore !== null ? meta.metacriticScore / 100 : 0.7;
  return clamp01(base);
}

export function scoreDiscoveryCandidates(
  candidates: GameMetadataLite[],
  aggregateProfile: PreferenceProfile,
  weights: DiscoveryWeights = DEFAULT_DISCOVERY_WEIGHTS,
): DiscoveredGameScored[] {
  const scored: DiscoveredGameScored[] = candidates.map((meta) => {
    const breakdown: DiscoveryScoreBreakdown = {
      genreTagFit: genreTagFit(meta, aggregateProfile),
      qualityFloor: qualityFloor(meta),
    };
    const total =
      weights.genreTagFit * breakdown.genreTagFit +
      weights.qualityFloor * breakdown.qualityFloor;
    return {
      appId: meta.appId,
      matchPercent: Math.round(clamp01(total) * 100),
      breakdown,
    };
  });
  scored.sort((a, b) => b.matchPercent - a.matchPercent);
  return scored;
}
```

You'll need to fix the import in this same file. The current import (from Task 2) only imports `GameMetadataLite`. Update the top of `src/lib/algorithm/discovery.ts` to:

```ts
import { isMultiplayer } from './multiplayer';
import {
  DEFAULT_DISCOVERY_WEIGHTS,
  type DiscoveredGameScored,
  type DiscoveryScoreBreakdown,
  type DiscoveryWeights,
  type GameMetadataLite,
  type PreferenceProfile,
} from './types';
```

(So `GameMetadataLite` is now imported alongside the new types.)

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run src/lib/algorithm/discovery.test.ts`
Expected: 11 passing tests (5 from Task 2 + 6 new).

Also run the full suite to check no regressions: `npx vitest run`
Expected: all tests pass.

- [ ] **Step 5: Commit**

```bash
git add src/lib/algorithm/discovery.ts src/lib/algorithm/discovery.test.ts src/lib/algorithm/types.ts
git commit -m "feat(discovery): add scoreDiscoveryCandidates with simplified scoring"
```

---

## Task 4: Wire discovery into `buildRecommendation`

**Files:**
- Modify: `src/lib/algorithm/recommend.ts`

This task does *not* modify the recommend-service yet — `buildRecommendation` accepts an optional `discoveryMetadata` map and produces an empty `discovery: []` when not provided. Task 5 wires the actual DB read.

- [ ] **Step 1: Add types and update RecommendResponse**

Open `src/lib/algorithm/recommend.ts`. Replace the existing imports block with:

```ts
import { buildPreferenceProfile } from './preference-profile';
import { computeCandidates } from './candidates';
import { scoreCandidates } from './group-score';
import { explainMatch } from './explain';
import { buildAggregateProfile } from './aggregate-profile';
import {
  selectDiscoveryCandidates,
  scoreDiscoveryCandidates,
} from './discovery';
import type {
  DiscoveryScoreBreakdown,
  GameMetadataFull,
  GameMetadataLite,
  MemberLibrary,
  MemberLibraryEntry,
  NearMiss,
  PreferenceProfile,
  ScoreBreakdown,
  ScoringWeights,
} from './types';
```

After the existing `RecommendedNearMiss` interface and *before* `RecommendResponse`, add:

```ts
export interface DiscoveredGame {
  appId: number;
  name: string | null;
  headerImageUrl: string | null;
  matchPercent: number;
  breakdown: DiscoveryScoreBreakdown;
  categories: Array<{ id: number; description: string }>;
  isFree: boolean;
}
```

Replace the `RecommendResponse` interface with:

```ts
export interface RecommendResponse {
  members: RecommendMember[];
  recommendations: RecommendedGame[];
  nearMisses: RecommendedNearMiss[];
  discovery: DiscoveredGame[];
  warnings: string[];
}
```

Add a constant near the top of the file (right after `const DEFAULT_TOP_N = 10;`):

```ts
const DISCOVERY_TRIGGER_THRESHOLD = 10;
const DISCOVERY_TOP_N = 6;
```

Extend `BuildRecommendationParams`:

```ts
export interface BuildRecommendationParams {
  members: RecommendMemberInput[];
  currentUserSteamId: string;
  metadataByAppId: Map<number, GameMetadataFull>;
  topN?: number;
  weights?: ScoringWeights;
  /**
   * Broader metadata pool for Discovery Mode. When provided AND the
   * intersection has fewer than DISCOVERY_TRIGGER_THRESHOLD candidates,
   * scored discovery games are returned in `response.discovery`. When
   * omitted or empty, `response.discovery` is `[]`.
   */
  discoveryMetadata?: Map<number, GameMetadataFull>;
}
```

- [ ] **Step 2: Compute discovery in `buildRecommendation`**

Inside the `buildRecommendation` function, after `recommendedNearMisses` is built and before `membersOut`, insert:

```ts
const discovery: DiscoveredGame[] = (() => {
  if (candidates.length >= DISCOVERY_TRIGGER_THRESHOLD) return [];
  if (!params.discoveryMetadata || params.discoveryMetadata.size === 0) return [];

  const profileList = Array.from(profiles.values());
  const aggregate = buildAggregateProfile(profileList);

  const ownedAppIds = new Set<number>();
  for (const m of members) {
    for (const g of m.library) ownedAppIds.add(g.appId);
  }

  const discoveryLite = new Map<number, GameMetadataLite>();
  for (const [appId, full] of params.discoveryMetadata.entries()) {
    discoveryLite.set(appId, liteFromFull(full));
  }

  const discoveryCandidates = selectDiscoveryCandidates(discoveryLite, ownedAppIds);
  const scored = scoreDiscoveryCandidates(discoveryCandidates, aggregate);
  const top = scored.slice(0, DISCOVERY_TOP_N);

  return top.map((s) => {
    const full = params.discoveryMetadata!.get(s.appId);
    return {
      appId: s.appId,
      name: full?.name ?? null,
      headerImageUrl: full?.headerImageUrl ?? null,
      matchPercent: s.matchPercent,
      breakdown: s.breakdown,
      categories: full?.categories ?? [],
      isFree: full?.isFree ?? false,
    };
  });
})();
```

Then update the return statement to include `discovery`:

```ts
  return {
    members: membersOut,
    recommendations,
    nearMisses: recommendedNearMisses,
    discovery,
    warnings,
  };
}
```

- [ ] **Step 3: Add integration tests**

Find `src/lib/algorithm/recommend.test.ts` (it already exists). Append these test cases to the existing `describe('buildRecommendation', ...)` block — do NOT remove or modify existing tests.

```ts
  it('returns an empty discovery list when no discoveryMetadata is provided', () => {
    const result = buildRecommendation({
      members: [],
      currentUserSteamId: '76561198000000001',
      metadataByAppId: new Map(),
    });
    expect(result.discovery).toEqual([]);
  });

  it('returns an empty discovery list when intersection is plentiful', () => {
    // Build a synthetic squad with 10+ multiplayer games in common.
    const owned: MemberLibraryEntry[] = [];
    const meta = new Map<number, GameMetadataFull>();
    for (let appId = 1; appId <= 12; appId++) {
      owned.push({ appId, playtimeForever: 60, playtime2Weeks: 0 });
      meta.set(appId, {
        appId,
        name: `Game ${appId}`,
        headerImageUrl: null,
        isFree: false,
        genres: [{ id: '1', description: 'Action' }],
        categories: [{ id: 1, description: 'Multi-player' }],
        tags: [],
        metacriticScore: 80,
      });
    }
    const result = buildRecommendation({
      members: [
        {
          steamId: '76561198000000001',
          displayName: 'A',
          avatarUrl: null,
          library: owned,
          libraryAccessible: true,
        },
        {
          steamId: '76561198000000002',
          displayName: 'B',
          avatarUrl: null,
          library: owned,
          libraryAccessible: true,
        },
      ],
      currentUserSteamId: '76561198000000001',
      metadataByAppId: meta,
      discoveryMetadata: new Map([
        [
          999,
          {
            appId: 999,
            name: 'Discovery Game',
            headerImageUrl: null,
            isFree: false,
            genres: [{ id: '1', description: 'Action' }],
            categories: [{ id: 1, description: 'Multi-player' }],
            tags: [],
            metacriticScore: 90,
          },
        ],
      ]),
    });
    // Intersection has 12 multiplayer games — above threshold.
    expect(result.discovery).toEqual([]);
  });

  it('populates discovery when intersection is thin', () => {
    const owned: MemberLibraryEntry[] = [
      { appId: 1, playtimeForever: 600, playtime2Weeks: 0 },
    ];
    const ownedMeta = new Map<number, GameMetadataFull>([
      [
        1,
        {
          appId: 1,
          name: 'The Only Game',
          headerImageUrl: null,
          isFree: false,
          genres: [{ id: '1', description: 'Action' }],
          categories: [{ id: 1, description: 'Multi-player' }],
          tags: [{ name: 'FPS', count: 100 }],
          metacriticScore: 70,
        },
      ],
    ]);
    const discoveryMeta = new Map<number, GameMetadataFull>([
      [
        500,
        {
          appId: 500,
          name: 'A Great Discovery',
          headerImageUrl: 'https://example.com/header.jpg',
          isFree: false,
          genres: [{ id: '1', description: 'Action' }],
          categories: [{ id: 1, description: 'Multi-player' }],
          tags: [{ name: 'FPS', count: 200 }],
          metacriticScore: 92,
        },
      ],
      // appId 1 must NOT appear in discovery (already owned).
      [
        1,
        ownedMeta.get(1)!,
      ],
    ]);

    const result = buildRecommendation({
      members: [
        {
          steamId: '76561198000000001',
          displayName: 'A',
          avatarUrl: null,
          library: owned,
          libraryAccessible: true,
        },
        {
          steamId: '76561198000000002',
          displayName: 'B',
          avatarUrl: null,
          library: owned,
          libraryAccessible: true,
        },
      ],
      currentUserSteamId: '76561198000000001',
      metadataByAppId: ownedMeta,
      discoveryMetadata: discoveryMeta,
    });

    expect(result.discovery).toHaveLength(1);
    expect(result.discovery[0].appId).toBe(500);
    expect(result.discovery[0].name).toBe('A Great Discovery');
    expect(result.discovery[0].matchPercent).toBeGreaterThan(0);
    expect(result.discovery[0].breakdown.genreTagFit).toBeGreaterThan(0);
    expect(result.discovery[0].breakdown.qualityFloor).toBeCloseTo(0.92);
  });
```

If `MemberLibraryEntry` is not already imported at the top of the test file, add it. (Read the existing test file first to verify the imports.)

- [ ] **Step 4: Run tests**

Run: `npx vitest run`
Expected: all tests pass (existing + 3 new).

Also run typecheck: `npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 5: Commit**

```bash
git add src/lib/algorithm/recommend.ts src/lib/algorithm/recommend.test.ts
git commit -m "feat(discovery): wire discovery into buildRecommendation"
```

---

## Task 5: Fetch discovery metadata pool in `recommend-service`

**Files:**
- Modify: `src/lib/recommend-service.ts`

The service currently fetches metadata only for owned appIds. Discovery needs broader access. We do a second cheap query gated on the intersection threshold so the common case sees no extra DB load.

The trick: we need to know `candidates.length` *before* deciding whether to fetch the broader pool, but the candidate computation lives inside `buildRecommendation`. The cleanest fix is to fetch the broader pool unconditionally when the intersection appears thin by a *cheap proxy* (number of overlapping appIds across users) — and let `buildRecommendation` do the precise multiplayer filtering. We optimise: only fetch when fewer than `DISCOVERY_TRIGGER_THRESHOLD * 3 = 30` candidate appIds appear in 2+ libraries — that bound is loose but cheap. (False positives just mean a slightly larger DB read; false negatives are blocked by buildRecommendation's strict threshold.)

A simpler approach: just fetch the broader pool always, but only when the squad has at least one member with an accessible library. The metadata table is bounded. Let's go with that — simplicity wins.

- [ ] **Step 1: Add the broader-pool fetch**

Open `src/lib/recommend-service.ts`. After the existing `metadataByAppId` map is built (around the bottom of the function, just before the `return buildRecommendation(...)` call), insert:

```ts
  const ownedAppIdSet = new Set(allAppIds);
  const broaderMetadataRows = await db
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
    .from(gameMetadata);

  const discoveryMetadata = new Map<number, GameMetadataFull>();
  for (const row of broaderMetadataRows) {
    if (ownedAppIdSet.has(row.appId)) continue;
    discoveryMetadata.set(row.appId, {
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
```

Then update the `return buildRecommendation(...)` call to:

```ts
  return buildRecommendation({
    members: memberInputs,
    currentUserSteamId,
    metadataByAppId,
    weights,
    discoveryMetadata,
  });
}
```

- [ ] **Step 2: Run tests**

Run: `npx vitest run`
Expected: all tests pass.

Run: `npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add src/lib/recommend-service.ts
git commit -m "feat(discovery): fetch broader metadata pool for discovery scoring"
```

---

## Task 6: Render discovery section on `/squad/ready`

**Files:**
- Modify: `src/app/squad/ready/page.tsx`

- [ ] **Step 1: Extend the client-side `RecommendResponse` interface**

Open `src/app/squad/ready/page.tsx`. Find the `RecommendationBreakdown`, `RecommendedGame`, `RecommendedNearMiss`, and `RecommendResponse` interfaces (near the top of the file, around lines 55-88).

After `RecommendedNearMiss`, add a new interface:

```tsx
interface DiscoveryBreakdown {
  genreTagFit: number;
  qualityFloor: number;
}

interface DiscoveredGame {
  appId: number;
  name: string | null;
  headerImageUrl: string | null;
  matchPercent: number;
  breakdown: DiscoveryBreakdown;
  categories: Array<{ id: number; description: string }>;
  isFree: boolean;
}
```

Replace the existing `RecommendResponse` interface with:

```tsx
interface RecommendResponse {
  members: FindGamesResponse['members'];
  recommendations: RecommendedGame[];
  nearMisses: RecommendedNearMiss[];
  discovery: DiscoveredGame[];
  warnings: string[];
}
```

- [ ] **Step 2: Render the Discovery section**

Find the `Results` component (around line 328). Inside its return JSX, find the existing "Near misses" section (around line 504, starting with `{recommendation !== null && recommendation.nearMisses.length > 0 && (`).

Insert a NEW section *immediately before* the Near misses section. Place this code right before that block:

```tsx
{recommendation !== null &&
  recommendation.discovery &&
  recommendation.discovery.length > 0 && (
    <section className="mt-10">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-zinc-500">
        Games to try together
      </h2>
      <p className="mt-1 text-xs text-zinc-600">
        Nobody in the squad owns these yet — picked to fit your collective taste
      </p>
      <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
        {recommendation.discovery.map((g, i) => (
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
            }}
          />
        ))}
      </div>
    </section>
  )}
```

The optional-chaining `recommendation.discovery && ...` handles the case where an old session payload (or a dev server caching an old response) lacks the field.

- [ ] **Step 3: Run typecheck + tests**

Run: `npx tsc --noEmit && npx vitest run`
Expected: typecheck clean; all tests pass.

- [ ] **Step 4: Commit**

```bash
git add src/app/squad/ready/page.tsx
git commit -m "feat(discovery): render discovery section on /squad/ready"
```

---

## Task 7: Render discovery section on `/results/:sessionId`

**Files:**
- Modify: `src/app/results/[sessionId]/page.tsx`

- [ ] **Step 1: Add the discovery section**

Open `src/app/results/[sessionId]/page.tsx`. Find the existing "Near misses" section (around line 156, starting with `{result.nearMisses.length > 0 && (`).

Insert a NEW section *immediately before* the Near misses section:

```tsx
        {result.discovery && result.discovery.length > 0 && (
          <section className="mt-10">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-zinc-500">
              Games to try together
            </h2>
            <p className="mt-1 text-xs text-zinc-600">
              Nobody in this squad owns these yet — picked to fit collective taste
            </p>
            <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
              {result.discovery.map((g, i) => (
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
                  }}
                />
              ))}
            </div>
          </section>
        )}
```

The `result.discovery && ...` check handles old sessions whose JSONB payload predates this field.

- [ ] **Step 2: Run typecheck**

Run: `npx tsc --noEmit`
Expected: clean.

(`result.discovery` is typed via `RecommendResponse` from `@/lib/algorithm/recommend` since `squadSessions.results` is `$type<RecommendResponse>()`. The Task 4 type extension flows through automatically. If the typecheck flags `result.discovery` as required and you removed the optional chaining, that's correct — but the runtime check stays for old rows.)

- [ ] **Step 3: Run full test suite**

Run: `npx vitest run`
Expected: all tests pass.

- [ ] **Step 4: Commit**

```bash
git add src/app/results/[sessionId]/page.tsx
git commit -m "feat(discovery): render discovery section on /results/:sessionId"
```

---

## Task 8: Docs

**Files:**
- Modify: `agent_docs/algorithm.md`
- Modify: `agent_docs/architecture.md`
- Modify: `CLAUDE.md`

- [ ] **Step 1: Update `agent_docs/algorithm.md`**

Open `agent_docs/algorithm.md`. Find the "Modules" table (it lists every file under `src/lib/algorithm/`). Add two new rows after the existing rows:

```markdown
| `aggregate-profile.ts` | `buildAggregateProfile(profiles)` → mean of per-user `PreferenceProfile`s, renormalised. Used by Discovery Mode. |
| `discovery.ts` | `selectDiscoveryCandidates(metadata, ownedAppIds)` filters to multiplayer non-owned games. `scoreDiscoveryCandidates(candidates, aggProfile, weights?)` ranks them with a 2-component score (genre/tag fit + quality floor). |
```

After the existing "Six-component score" table, insert a new section:

````markdown
## Discovery Mode

Triggered when fewer than 10 multiplayer candidates land in the intersection.
Returns up to 6 games nobody in the squad owns yet, ranked by a simplified
2-component score against the squad's *aggregate* preference profile.

### Aggregate profile

```
genreAffinity = renormalise(mean of per-user genreAffinity vectors)
tagAffinity   = renormalise(mean of per-user tagAffinity vectors)
multiplayerMode = element-wise mean (no renormalisation; preserves
                  magnitudes when nobody plays multiplayer)
```

### Scoring

| Component | Weight | Formula |
|---|---|---|
| Genre/Tag Fit | 0.7 | `0.5 × Σ aggProfile.genreAffinity[g] + 0.5 × Σ aggProfile.tagAffinity[t]` (top 10 tags only) |
| Quality Floor | 0.3 | `metacritic / 100` (default 0.7) |

Total × 100 = `matchPercent`. Component-zero ranges from 21 (fallback quality
on a no-fit game) to 100 (perfect fit + Metacritic 100). The four
play-history components from the main scoring formula are dropped because
unowned games have no playtime signal.

### Pipeline

`recommend-service.ts` fetches the full `game_metadata` table (excluding
appIds owned by any squad member) into `discoveryMetadata`. If
`candidates.length < 10`, `buildRecommendation()` builds the aggregate
profile, filters to multiplayer-only candidates via
`selectDiscoveryCandidates`, scores them, and returns the top 6 in
`RecommendResponse.discovery`. Otherwise `discovery` is `[]`.
````

- [ ] **Step 2: Update `agent_docs/architecture.md`**

Open `agent_docs/architecture.md`. Find the algorithm section (it should list files under `src/lib/algorithm/` if your version of the doc has that detail, or the data flow). Add a paragraph noting Discovery Mode:

```markdown
**Discovery Mode** is a fallback that activates when the squad's intersection
has fewer than 10 multiplayer candidates. The recommend-service fetches the
full `game_metadata` cache (minus owned appIds) and `buildRecommendation`
scores them against an aggregate squad profile — see `agent_docs/algorithm.md`
for the formulas. The output is shipped in `RecommendResponse.discovery` and
rendered as a "Games to try together" section on both `/squad/ready` and
`/results/:sessionId`. The `squad_sessions.results` JSONB column already
typed as `$type<RecommendResponse>()` so the new field is persisted without
schema work; UI code defensively guards `result.discovery ?? []` for
pre-Discovery sessions.
```

If the file already has a discovery-mode section (it shouldn't), update in place rather than duplicating.

- [ ] **Step 3: Update `CLAUDE.md`**

Open `CLAUDE.md`. Find the "Algorithm Reference" section. After the existing "Three stages" block, append:

```markdown
### Discovery Mode

When `candidates.length < 10` (multiplayer-filtered intersection), an
additional "Games to try together" list is computed: aggregate squad
preference profile (mean + renormalise) is scored against multiplayer
games in the broader `game_metadata` cache that nobody in the squad owns.
Simplified weights: 0.7 genre/tag fit + 0.3 quality floor. Top 6 returned
in `response.discovery`. Full details in `agent_docs/algorithm.md`.
```

Also find the `lib/algorithm/` block in the Project Structure tree. The current entries are:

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

Add `aggregate-profile.ts` and `discovery.ts` in alphabetical order:

```
│   └── algorithm/
│       ├── aggregate-profile.ts
│       ├── candidates.ts
│       ├── discovery.ts
│       ├── explain.ts
│       ├── group-score.ts
│       ├── multiplayer.ts
│       ├── preference-profile.ts
│       ├── recency.ts
│       ├── recommend.ts
│       └── types.ts
```

- [ ] **Step 4: Commit**

```bash
git add agent_docs/algorithm.md agent_docs/architecture.md CLAUDE.md
git commit -m "docs(discovery): document Discovery Mode and update structure"
```

---

## Self-review checklist (done by plan author)

- **Spec coverage:** trigger condition (Task 4 const + condition), aggregate profile (Task 1), candidate selection (Task 2), simplified scoring (Task 3), recommend integration (Task 4), DB read (Task 5), `/squad/ready` UI (Task 6), `/results/:sessionId` UI (Task 7), docs (Task 8). All scope items covered.
- **Backwards compat:** UI tasks both guard `result.discovery` against being absent (old sessions). Confirmed in Tasks 6/7.
- **Type consistency:** `DiscoveredGame` shape matches between `recommend.ts` (server-side full type) and the client mirror in `page.tsx`. `DiscoveryScoreBreakdown` shape (`genreTagFit`, `qualityFloor`) used identically across types.ts, discovery.ts, and recommend.ts.
- **Trigger threshold consistency:** `DISCOVERY_TRIGGER_THRESHOLD = 10` defined once in `recommend.ts`. Plan prose says "<10". Match.
- **YAGNI:** no DB schema changes (the JSONB `$type` annotation propagates), no new dependencies, no new endpoints.
- **TDD:** Tasks 1, 2, 3 are pure helpers and follow strict test-first. Task 4 has integration tests added to existing recommend.test.ts. Tasks 5–7 are I/O / UI and rely on the lower-layer tests + manual smoke.

---

## Notes for the implementer

- **Don't add a SQL `WHERE` to filter discovery metadata** unless DB load proves problematic. The metadata table is bounded by what users have ever enriched; filtering in Node by multiplayer + ownership is fast enough.
- **Don't paginate discovery DB results.** The full table fits comfortably in a single Drizzle select for current scale.
- **Old sessions:** if you load an existing share URL after this is deployed, `result.discovery` will be `undefined`. Tasks 6 and 7 both add defensive guards. Don't replace them with `result.discovery.length > 0` (which would crash on undefined).
- **Owned-appIds set** is built fresh inside `buildRecommendation` (Task 4). It includes inaccessible-library members' games too — that's correct: we exclude any game *anyone in the named squad* owns, regardless of accessibility.
- **The `recommend.test.ts` file already exists.** Read it first to match its style and imports before appending Task 4's new tests. Don't restructure existing tests.
- **Turbopack 0xc0000142 on Windows**: if the dev server crashes after these edits, delete `.next/` and restart.
