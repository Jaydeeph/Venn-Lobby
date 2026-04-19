# Phase 4 — Algorithm Core (Session 8) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the pure-function algorithm core that turns squad libraries + game metadata into a ranked list of game recommendations — preference profiles, intersection candidates, six-component scoring, and human-readable "why this match" text. Produces a fully-tested library that Session 9 will wire into `POST /api/recommend`.

**Architecture:** Every module under `src/lib/algorithm/` is a pure function of its inputs — no DB, no network, no side effects. A shared `types.ts` defines the contract. The dependency DAG flows: `recency → preference-profile → group-score / explain`; `multiplayer` and `candidates` are independent helpers consumed by the endpoint layer. This structure means every module is unit-testable in isolation, and Session 9 glues them to live data.

**Tech Stack:** Pure TypeScript, vitest, no new dependencies. Consumes the shapes already on `game_metadata` (Store genres + categories, SteamSpy tags) and `user_games` (playtime_forever + playtime_2weeks) from Sessions 6-7.

---

## Scope boundary — simplifications from PLAN.md

These divergences are locked in; each has a rationale. Flag in the plan's final agent_docs commit so future sessions know.

1. **Recency uses 3 buckets, not 6.** PLAN.md's six-bucket ladder (2 weeks / 3 months / 1 year / 1-3 yr / 3+ yr / never played) needs a per-game last-played timestamp. Steam's `GetOwnedGames` doesn't return one — we only get `playtime_2weeks` (binary: played in last 14 days or not). To get finer resolution we'd need to add per-user `GetRecentlyPlayedGames` calls and a new DB column; out of scope for Session 8. The three buckets are: **Recent (played in last 2 weeks) = 2.0**, **Played (played ever but not recently) = 1.0**, **Never played = 0.05**.

2. **Completion boost deferred.** PLAN.md's "×1.3 if user's playtime > SteamSpy median" requires `median_forever` from SteamSpy, which Session 7 explicitly deferred to avoid a schema migration. Session 8 skips the completion multiplier; Phase 4.5 can add it when the column exists.

3. **Recently-released boost deferred.** PLAN.md's "×1.2 if released <6 months ago" requires parsing Steam's free-form date strings (e.g. `"9 Jul, 2013"` vs `"Coming Soon"` vs `"2014"`). Out of scope for Session 8; defer to Phase 4.5.

4. **Genre Compatibility uses arithmetic mean, not geometric mean.** GM tanks to 0 when any squad member has zero affinity for the candidate's genres — too harsh for new-to-the-genre friends. AM averages cleanly and explains better ("on average the squad has X affinity").

5. **Session 8 delivers algorithm library only.** No endpoint, no DB reads, no UI. Session 9 wires `/api/recommend`, handles edge cases (empty intersection discovery mode, top-10 cap), and does integration testing.

6. **MMO mode is sourced from SteamSpy tag "Massively Multiplayer".** Co-op from Store categories {9, 38, 39}. PvP from {36, 49}. These three booleans per game feed the user's `multiplayerMode` vector.

7. **Missing metadata → neutral defaults** (no metacritic → 0.7; empty genres/tags → contribute nothing to affinity; empty categories → treated as "not multiplayer-capable" and excluded from recommendations).

8. **Top 3 Near Misses always returned.** Not gated behind `intersection < 5` — always a secondary section.

---

## File Structure

**New files (all under `src/lib/algorithm/`):**

| File | Responsibility |
|---|---|
| `types.ts` | Shared types: `PreferenceProfile`, `MultiplayerMode`, `ScoringWeights`, `ScoredGame`, `ScoreBreakdown`, `Candidate`, `NearMiss`, `MemberLibrary` |
| `recency.ts` | `recencyWeight(playtime2Weeks, playtimeForever) → number` |
| `recency.test.ts` | Covers all 3 buckets including edge cases |
| `multiplayer.ts` | `MULTIPLAYER_CATEGORY_IDS`, `COOP_CATEGORY_IDS`, `PVP_CATEGORY_IDS` constants + `isMultiplayer(categories) → boolean` + `classifyMode(categories, tags) → { coop, pvp, mmo }` |
| `multiplayer.test.ts` | Covers all category combos |
| `preference-profile.ts` | `buildPreferenceProfile(library, metadataByAppId) → PreferenceProfile` |
| `preference-profile.test.ts` | Empty library, single game, recency weighting, tag normalization, mode detection |
| `candidates.ts` | `computeCandidates(members, metadataByAppId) → { candidates, nearMisses }` |
| `candidates.test.ts` | Intersection filter, multiplayer filter, near-miss (N-1 owners) |
| `group-score.ts` | `scoreCandidates(candidates, profiles, metadataByAppId, weights?) → ScoredGame[]` + helpers for each of 6 components |
| `group-score.test.ts` | Each component tested in isolation + aggregate |
| `explain.ts` | `explainMatch(scored, metadataByAppId) → string` |
| `explain.test.ts` | Top-2-component prose generation |

**Modified files:**

- `agent_docs/architecture.md` — add `algorithm/` to directory map, update Progress.
- New: `agent_docs/algorithm.md` — concise operational reference (formulas, data shapes, where each module lives). Worth its own file because Phase 4 is large.

**Not touched:**

- `src/app/api/squad/find-games/route.ts` — keep the raw intersection endpoint unchanged. Phase 4's scoring lives behind the new `/api/recommend` endpoint (Session 9).
- `src/lib/db/schema.ts` — no schema changes. All needed columns already exist.

---

## Algorithm Reference (locked-in formulas)

### Stage 2 — Preference Profile

For each game `g` in a user's library with metadata:

```
hours = g.playtime_forever / 60          // playtime_forever is minutes
recency = recencyWeight(g.playtime_2weeks, g.playtime_forever)
weight = log2(1 + hours) × recency

// Genre contribution
for each genre in g.genres (from Store):
  genreAffinityRaw[genre.description] += weight

// Tag contribution (normalized per-game so 45k-vote Dota doesn't drown 300-vote indies)
tagSum = sum of tag.count for t in g.tags
for each t in g.tags:
  tagAffinityRaw[t.name] += weight × (t.count / tagSum)

// Multiplayer mode signal (each game can contribute to 0, 1, 2, or 3 modes)
if g.categories contains any of {9, 38, 39}: coopRaw += weight
if g.categories contains any of {36, 49}:    pvpRaw  += weight
if g.tags contains "Massively Multiplayer":  mmoRaw  += weight
```

After iterating all library games:

```
// Normalize affinities to sum = 1.0 (empty library → all zeros, which downstream handles)
genreAffinity = normalize(genreAffinityRaw)
tagAffinity   = normalize(tagAffinityRaw)

// Multiplayer mode as percentages (sum to 1.0 if any mode signal, else all zeros)
total = coopRaw + pvpRaw + mmoRaw
multiplayerMode = total > 0
  ? { coop: coopRaw/total, pvp: pvpRaw/total, mmo: mmoRaw/total }
  : { coop: 0, pvp: 0, mmo: 0 }
```

### Stage 3 — Six-Component Scoring

For each candidate game `c` in the intersection, with squad members `{u1, ..., un}` and their profiles, the per-component scores are each in `[0, 1]`:

**Genre Compatibility (weight 0.30):**
```
for each user u:
  genreFit_u = sum over g in c.genres: u.genreAffinity[g.description]  // missing → 0
  tagFit_u   = sum over t in c.tags.slice(0, 10): u.tagAffinity[t.name]  // top 10 tags by count
  combined_u = 0.5 × genreFit_u + 0.5 × tagFit_u
genreCompat = clamp01( average(combined_u for all u) )
```
Note: `genreAffinity` and `tagAffinity` each normalise to sum=1, so `genreFit_u` is in [0, 1] regardless of how many genres the game has. `combined_u` is in [0, 1]. Clamp defensively.

**Collective Playtime Signal (weight 0.20):**
```
rawScore(c) = sum over users u: log2(1 + u.playtime_hours(c))
poolMax = max rawScore across all candidates
collectivePlaytime = poolMax > 0 ? rawScore(c) / poolMax : 0
```
Always in [0, 1]; the top-playtime candidate scores 1.0.

**Recency Bonus (weight 0.15):**
```
raw = max over users u: recencyWeight(u's playtime_2weeks on c, u's playtime_forever on c)
recencyBonus = raw / 2.0    // 2.0 is the max recency weight (last 2 weeks)
```
Range [0.025, 1.0] (0.025 = 0.05/2 for "nobody in squad has played").

**Engagement Balance (weight 0.15):**
```
times = [u.playtime_hours(c) for u in squad]
if sum(times) == 0: engagementBalance = 0
else:
  mean = average(times)
  std  = sqrt(variance(times))
  cv   = std / mean
  engagementBalance = clamp01(1 - cv)
```
Lots-of-hours-evenly-distributed scores 1. Lopsided "one person loves it" scores close to 0.

**Novelty Factor (weight 0.10):**
```
for each user u:
  userTotal_u = sum of playtime_hours across ALL of u's library games
  frac_u = userTotal_u > 0 ? u.playtime_hours(c) / userTotal_u : 0
noveltyFactor = clamp01(1 - average(frac_u))
```
1 = nobody spent disproportionate hours on this. 0 = it's everyone's only game.

**Quality Floor (weight 0.10):**
```
base = c.metacriticScore !== null ? c.metacriticScore / 100 : 0.7
qualityFloor = clamp01(base)
```
(Recently-released boost deferred to Phase 4.5.)

**Aggregate:**
```
totalScore = (
  0.30 × genreCompat +
  0.20 × collectivePlaytime +
  0.15 × recencyBonus +
  0.15 × engagementBalance +
  0.10 × noveltyFactor +
  0.10 × qualityFloor
)
matchPercent = round(totalScore × 100)
```

### Stage 1 — Intersection candidates

```
intersection = games where every squad member's library contains the appId
nearMisses   = games where exactly (n-1) squad members own it, with list of missing steamIds

Filter candidates (intersection only, NOT near-misses): keep if at least one of
c.categories matches MULTIPLAYER_CATEGORY_IDS = {1, 9, 27, 36, 37, 38, 39, 49}

Near-misses are NOT filtered by multiplayer — they're "who might fill this gap"
and a user might want to buy Portal 2 single-player too.
```

---

## Task 1: Types + Recency Helper (TDD)

**Files:**
- Create: `D:\Web Development\VennLobby\src\lib\algorithm\types.ts`
- Create: `D:\Web Development\VennLobby\src\lib\algorithm\recency.ts`
- Create: `D:\Web Development\VennLobby\src\lib\algorithm\recency.test.ts`

### Step 1: Create the types file

Write `src/lib/algorithm/types.ts`:

```ts
export interface MultiplayerMode {
  coop: number;
  pvp: number;
  mmo: number;
}

export interface PreferenceProfile {
  genreAffinity: Record<string, number>;
  tagAffinity: Record<string, number>;
  multiplayerMode: MultiplayerMode;
}

export interface ScoringWeights {
  genreCompatibility: number;
  collectivePlaytime: number;
  recencyBonus: number;
  engagementBalance: number;
  noveltyFactor: number;
  qualityFloor: number;
}

export const DEFAULT_SCORING_WEIGHTS: ScoringWeights = {
  genreCompatibility: 0.30,
  collectivePlaytime: 0.20,
  recencyBonus: 0.15,
  engagementBalance: 0.15,
  noveltyFactor: 0.10,
  qualityFloor: 0.10,
};

export interface ScoreBreakdown {
  genreCompatibility: number;
  collectivePlaytime: number;
  recencyBonus: number;
  engagementBalance: number;
  noveltyFactor: number;
  qualityFloor: number;
}

export interface ScoredGame {
  appId: number;
  matchPercent: number;
  breakdown: ScoreBreakdown;
}

export interface MemberLibraryEntry {
  appId: number;
  playtimeForever: number;  // minutes (matches schema)
  playtime2Weeks: number;   // minutes
}

export interface MemberLibrary {
  steamId: string;
  games: MemberLibraryEntry[];
}

export interface Candidate {
  appId: number;
}

export interface NearMiss {
  appId: number;
  missingSteamIds: string[];
}

export interface GameMetadataLite {
  appId: number;
  genres: Array<{ id: string; description: string }>;
  categories: Array<{ id: number; description: string }>;
  tags: Array<{ name: string; count: number }>;
  metacriticScore: number | null;
}
```

### Step 2: Write failing tests for recency

Write `src/lib/algorithm/recency.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { recencyWeight, RECENCY_RECENT, RECENCY_PLAYED, RECENCY_NEVER } from './recency';

describe('recencyWeight', () => {
  it('returns RECENCY_RECENT when playtime_2weeks > 0', () => {
    expect(recencyWeight(60, 500)).toBe(RECENCY_RECENT);
    expect(recencyWeight(1, 1)).toBe(RECENCY_RECENT);
  });

  it('returns RECENCY_PLAYED when playtime_2weeks is 0 but playtime_forever > 0', () => {
    expect(recencyWeight(0, 500)).toBe(RECENCY_PLAYED);
    expect(recencyWeight(0, 1)).toBe(RECENCY_PLAYED);
  });

  it('returns RECENCY_NEVER when playtime_forever is 0', () => {
    expect(recencyWeight(0, 0)).toBe(RECENCY_NEVER);
  });

  it('constants have expected values per plan', () => {
    expect(RECENCY_RECENT).toBe(2.0);
    expect(RECENCY_PLAYED).toBe(1.0);
    expect(RECENCY_NEVER).toBe(0.05);
  });
});
```

### Step 3: Run; expect fail

```bash
cd 'D:/Web Development/VennLobby' && npm test -- recency
```
Expected: FAIL — module not found.

### Step 4: Implement

Write `src/lib/algorithm/recency.ts`:

```ts
export const RECENCY_RECENT = 2.0;  // played in last 2 weeks
export const RECENCY_PLAYED = 1.0;  // played at some point but not recently
export const RECENCY_NEVER = 0.05;  // in library but never launched

export function recencyWeight(
  playtime2Weeks: number,
  playtimeForever: number,
): number {
  if (playtime2Weeks > 0) return RECENCY_RECENT;
  if (playtimeForever > 0) return RECENCY_PLAYED;
  return RECENCY_NEVER;
}
```

### Step 5: Run; expect pass

```bash
cd 'D:/Web Development/VennLobby' && npm test -- recency
```
Expected: `4 passed`.

### Step 6: Commit

```bash
cd 'D:/Web Development/VennLobby' && git add src/lib/algorithm/types.ts src/lib/algorithm/recency.ts src/lib/algorithm/recency.test.ts && git commit -m "feat(algorithm): shared types + recency weight helper"
```

---

## Task 2: Multiplayer Classification (TDD)

**Files:**
- Create: `D:\Web Development\VennLobby\src\lib\algorithm\multiplayer.ts`
- Create: `D:\Web Development\VennLobby\src\lib\algorithm\multiplayer.test.ts`

### Step 1: Write failing tests

Write `src/lib/algorithm/multiplayer.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import {
  MULTIPLAYER_CATEGORY_IDS,
  COOP_CATEGORY_IDS,
  PVP_CATEGORY_IDS,
  MMO_TAG_NAME,
  isMultiplayer,
  classifyMode,
} from './multiplayer';

describe('multiplayer constants', () => {
  it('MULTIPLAYER_CATEGORY_IDS matches the plan', () => {
    expect([...MULTIPLAYER_CATEGORY_IDS].sort((a, b) => a - b)).toEqual(
      [1, 9, 27, 36, 37, 38, 39, 49],
    );
  });

  it('COOP_CATEGORY_IDS is {9, 38, 39}', () => {
    expect([...COOP_CATEGORY_IDS].sort((a, b) => a - b)).toEqual([9, 38, 39]);
  });

  it('PVP_CATEGORY_IDS is {36, 49}', () => {
    expect([...PVP_CATEGORY_IDS].sort((a, b) => a - b)).toEqual([36, 49]);
  });

  it('MMO_TAG_NAME is "Massively Multiplayer"', () => {
    expect(MMO_TAG_NAME).toBe('Massively Multiplayer');
  });
});

describe('isMultiplayer', () => {
  it('returns true when at least one multiplayer category id is present', () => {
    expect(isMultiplayer([{ id: 1, description: 'Multi-player' }])).toBe(true);
    expect(isMultiplayer([{ id: 9, description: 'Co-op' }])).toBe(true);
    expect(
      isMultiplayer([
        { id: 2, description: 'Single-player' },
        { id: 36, description: 'Online PvP' },
      ]),
    ).toBe(true);
  });

  it('returns false when no multiplayer category present', () => {
    expect(isMultiplayer([{ id: 2, description: 'Single-player' }])).toBe(false);
    expect(isMultiplayer([])).toBe(false);
  });
});

describe('classifyMode', () => {
  it('detects co-op from categories 9, 38, 39', () => {
    expect(classifyMode([{ id: 9, description: 'Co-op' }], [])).toEqual({
      coop: true,
      pvp: false,
      mmo: false,
    });
    expect(classifyMode([{ id: 38, description: 'Online Co-op' }], [])).toEqual({
      coop: true,
      pvp: false,
      mmo: false,
    });
  });

  it('detects pvp from categories 36, 49', () => {
    expect(classifyMode([{ id: 36, description: 'Online PvP' }], [])).toEqual({
      coop: false,
      pvp: true,
      mmo: false,
    });
    expect(classifyMode([{ id: 49, description: 'PvP' }], [])).toEqual({
      coop: false,
      pvp: true,
      mmo: false,
    });
  });

  it('detects mmo from "Massively Multiplayer" SteamSpy tag', () => {
    expect(
      classifyMode([], [{ name: 'Massively Multiplayer', count: 5000 }]),
    ).toEqual({ coop: false, pvp: false, mmo: true });
  });

  it('can flag multiple modes simultaneously', () => {
    expect(
      classifyMode(
        [
          { id: 9, description: 'Co-op' },
          { id: 36, description: 'Online PvP' },
        ],
        [{ name: 'Massively Multiplayer', count: 3000 }],
      ),
    ).toEqual({ coop: true, pvp: true, mmo: true });
  });

  it('returns all-false when no relevant signals', () => {
    expect(classifyMode([{ id: 1, description: 'Multi-player' }], [])).toEqual({
      coop: false,
      pvp: false,
      mmo: false,
    });
  });
});
```

### Step 2: Run; expect fail

```bash
cd 'D:/Web Development/VennLobby' && npm test -- multiplayer
```
Expected: FAIL — module not found.

### Step 3: Implement

Write `src/lib/algorithm/multiplayer.ts`:

```ts
export const MULTIPLAYER_CATEGORY_IDS = new Set<number>([1, 9, 27, 36, 37, 38, 39, 49]);
export const COOP_CATEGORY_IDS = new Set<number>([9, 38, 39]);
export const PVP_CATEGORY_IDS = new Set<number>([36, 49]);
export const MMO_TAG_NAME = 'Massively Multiplayer';

export function isMultiplayer(
  categories: Array<{ id: number; description: string }>,
): boolean {
  for (const c of categories) {
    if (MULTIPLAYER_CATEGORY_IDS.has(c.id)) return true;
  }
  return false;
}

export function classifyMode(
  categories: Array<{ id: number; description: string }>,
  tags: Array<{ name: string; count: number }>,
): { coop: boolean; pvp: boolean; mmo: boolean } {
  let coop = false;
  let pvp = false;
  let mmo = false;
  for (const c of categories) {
    if (COOP_CATEGORY_IDS.has(c.id)) coop = true;
    if (PVP_CATEGORY_IDS.has(c.id)) pvp = true;
  }
  for (const t of tags) {
    if (t.name === MMO_TAG_NAME) {
      mmo = true;
      break;
    }
  }
  return { coop, pvp, mmo };
}
```

### Step 4: Run; expect pass

```bash
cd 'D:/Web Development/VennLobby' && npm test -- multiplayer
```
Expected: all tests pass.

### Step 5: Commit

```bash
cd 'D:/Web Development/VennLobby' && git add src/lib/algorithm/multiplayer.ts src/lib/algorithm/multiplayer.test.ts && git commit -m "feat(algorithm): multiplayer category + mode classification helpers"
```

---

## Task 3: Preference Profile Builder (TDD)

**Files:**
- Create: `D:\Web Development\VennLobby\src\lib\algorithm\preference-profile.ts`
- Create: `D:\Web Development\VennLobby\src\lib\algorithm\preference-profile.test.ts`

**Design:** Pure function. Takes a user's library (array of `{ appId, playtimeForever, playtime2Weeks }`) and a metadata index (`Map<appId, GameMetadataLite>`). For each game, compute `weight = log2(1 + hrs) × recency`. Accumulate into `genreAffinityRaw`, `tagAffinityRaw` (per-game-normalized via `count / sum`), and the three mode raw totals. Then normalize.

**Data shape note:** `playtimeForever` and `playtime2Weeks` are in MINUTES per the schema. Convert to hours before log2. Game metadata might be missing from the index (if the user owns a game we've never enriched) — skip those silently.

### Step 1: Write failing tests

Write `src/lib/algorithm/preference-profile.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { buildPreferenceProfile } from './preference-profile';
import type { MemberLibraryEntry, GameMetadataLite } from './types';

function mdMap(entries: GameMetadataLite[]): Map<number, GameMetadataLite> {
  return new Map(entries.map((e) => [e.appId, e]));
}

describe('buildPreferenceProfile', () => {
  it('returns all-zero profile for empty library', () => {
    const profile = buildPreferenceProfile([], mdMap([]));
    expect(profile.genreAffinity).toEqual({});
    expect(profile.tagAffinity).toEqual({});
    expect(profile.multiplayerMode).toEqual({ coop: 0, pvp: 0, mmo: 0 });
  });

  it('returns all-zero profile when every library entry has no metadata', () => {
    const profile = buildPreferenceProfile(
      [{ appId: 111, playtimeForever: 600, playtime2Weeks: 0 }],
      mdMap([]),
    );
    expect(profile.genreAffinity).toEqual({});
  });

  it('normalises genreAffinity to sum=1 for a single-genre library', () => {
    const library: MemberLibraryEntry[] = [
      { appId: 1, playtimeForever: 600, playtime2Weeks: 0 }, // 10 hrs, played
    ];
    const meta = mdMap([
      {
        appId: 1,
        genres: [{ id: '1', description: 'Action' }],
        categories: [],
        tags: [],
        metacriticScore: null,
      },
    ]);
    const profile = buildPreferenceProfile(library, meta);
    expect(profile.genreAffinity).toEqual({ Action: 1 });
  });

  it('distributes affinity across multiple genres on one game', () => {
    const library: MemberLibraryEntry[] = [
      { appId: 1, playtimeForever: 600, playtime2Weeks: 0 },
    ];
    const meta = mdMap([
      {
        appId: 1,
        genres: [
          { id: '1', description: 'Action' },
          { id: '2', description: 'Strategy' },
        ],
        categories: [],
        tags: [],
        metacriticScore: null,
      },
    ]);
    const profile = buildPreferenceProfile(library, meta);
    expect(profile.genreAffinity.Action).toBeCloseTo(0.5, 5);
    expect(profile.genreAffinity.Strategy).toBeCloseTo(0.5, 5);
  });

  it('weights recently-played games higher than older games', () => {
    // Two games, same hours, same genre, one played recently
    const library: MemberLibraryEntry[] = [
      { appId: 1, playtimeForever: 600, playtime2Weeks: 60 }, // recent
      { appId: 2, playtimeForever: 600, playtime2Weeks: 0 },  // not recent
    ];
    const meta = mdMap([
      {
        appId: 1,
        genres: [{ id: '1', description: 'Action' }],
        categories: [],
        tags: [],
        metacriticScore: null,
      },
      {
        appId: 2,
        genres: [{ id: '2', description: 'Strategy' }],
        categories: [],
        tags: [],
        metacriticScore: null,
      },
    ]);
    const profile = buildPreferenceProfile(library, meta);
    // Recent game's genre should get higher share
    expect(profile.genreAffinity.Action).toBeGreaterThan(profile.genreAffinity.Strategy);
    // Ratio: RECENCY_RECENT (2.0) / RECENCY_PLAYED (1.0) = 2
    // So Action should be 2/3, Strategy 1/3
    expect(profile.genreAffinity.Action).toBeCloseTo(2 / 3, 3);
    expect(profile.genreAffinity.Strategy).toBeCloseTo(1 / 3, 3);
  });

  it('normalises per-game tag counts so high-vote games do not drown out low-vote games', () => {
    // Game 1 has Dota-style massive tag counts; game 2 has indie counts.
    // Each contributes equal weight since we normalise by tag sum within game.
    const library: MemberLibraryEntry[] = [
      { appId: 1, playtimeForever: 600, playtime2Weeks: 0 },
      { appId: 2, playtimeForever: 600, playtime2Weeks: 0 },
    ];
    const meta = mdMap([
      {
        appId: 1,
        genres: [],
        categories: [],
        tags: [
          { name: 'MOBA', count: 45000 },
          { name: 'Strategy', count: 42000 },
        ],
        metacriticScore: null,
      },
      {
        appId: 2,
        genres: [],
        categories: [],
        tags: [
          { name: 'Roguelike', count: 300 },
          { name: 'Indie', count: 200 },
        ],
        metacriticScore: null,
      },
    ]);
    const profile = buildPreferenceProfile(library, meta);
    // Sum of all four tag affinities should be 1
    const sum =
      profile.tagAffinity.MOBA +
      profile.tagAffinity.Strategy +
      profile.tagAffinity.Roguelike +
      profile.tagAffinity.Indie;
    expect(sum).toBeCloseTo(1, 5);
    // MOBA (bigger share within Dota) should roughly equal Roguelike (bigger share within indie)
    expect(profile.tagAffinity.MOBA).toBeCloseTo(profile.tagAffinity.Roguelike * (45000 / 87000) / (300 / 500), 1);
  });

  it('classifies multiplayer modes using Store categories and SteamSpy tags', () => {
    const library: MemberLibraryEntry[] = [
      { appId: 1, playtimeForever: 600, playtime2Weeks: 0 }, // co-op game
      { appId: 2, playtimeForever: 600, playtime2Weeks: 0 }, // pvp game
      { appId: 3, playtimeForever: 600, playtime2Weeks: 0 }, // mmo
    ];
    const meta = mdMap([
      {
        appId: 1,
        genres: [],
        categories: [{ id: 9, description: 'Co-op' }],
        tags: [],
        metacriticScore: null,
      },
      {
        appId: 2,
        genres: [],
        categories: [{ id: 49, description: 'PvP' }],
        tags: [],
        metacriticScore: null,
      },
      {
        appId: 3,
        genres: [],
        categories: [],
        tags: [{ name: 'Massively Multiplayer', count: 5000 }],
        metacriticScore: null,
      },
    ]);
    const profile = buildPreferenceProfile(library, meta);
    // Equal hours on each → equal weight → each mode = 1/3
    expect(profile.multiplayerMode.coop).toBeCloseTo(1 / 3, 3);
    expect(profile.multiplayerMode.pvp).toBeCloseTo(1 / 3, 3);
    expect(profile.multiplayerMode.mmo).toBeCloseTo(1 / 3, 3);
  });

  it('never-played games contribute very little (weight 0.05)', () => {
    const library: MemberLibraryEntry[] = [
      { appId: 1, playtimeForever: 600, playtime2Weeks: 0 }, // played
      { appId: 2, playtimeForever: 0, playtime2Weeks: 0 },   // never played
    ];
    const meta = mdMap([
      {
        appId: 1,
        genres: [{ id: '1', description: 'Action' }],
        categories: [],
        tags: [],
        metacriticScore: null,
      },
      {
        appId: 2,
        genres: [{ id: '2', description: 'Strategy' }],
        categories: [],
        tags: [],
        metacriticScore: null,
      },
    ]);
    const profile = buildPreferenceProfile(library, meta);
    // log2(1+10)*1.0 vs log2(1+0)*0.05 = log2(11) vs 0, so Action dominates.
    // log2(1+0) = 0, so Strategy contributes 0 to raw. After normalisation, Action=1, Strategy=0.
    expect(profile.genreAffinity.Action).toBeCloseTo(1, 5);
    expect(profile.genreAffinity.Strategy ?? 0).toBeCloseTo(0, 5);
  });

  it('skips library entries with no metadata (silently)', () => {
    const library: MemberLibraryEntry[] = [
      { appId: 1, playtimeForever: 600, playtime2Weeks: 0 },
      { appId: 999, playtimeForever: 600, playtime2Weeks: 0 }, // no metadata
    ];
    const meta = mdMap([
      {
        appId: 1,
        genres: [{ id: '1', description: 'Action' }],
        categories: [],
        tags: [],
        metacriticScore: null,
      },
    ]);
    const profile = buildPreferenceProfile(library, meta);
    expect(profile.genreAffinity).toEqual({ Action: 1 });
  });
});
```

### Step 2: Run; expect fail

```bash
cd 'D:/Web Development/VennLobby' && npm test -- preference-profile
```

### Step 3: Implement

Write `src/lib/algorithm/preference-profile.ts`:

```ts
import { recencyWeight } from './recency';
import { COOP_CATEGORY_IDS, PVP_CATEGORY_IDS, MMO_TAG_NAME } from './multiplayer';
import type {
  GameMetadataLite,
  MemberLibraryEntry,
  PreferenceProfile,
} from './types';

function normalize(raw: Record<string, number>): Record<string, number> {
  const total = Object.values(raw).reduce((s, v) => s + v, 0);
  if (total <= 0) return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (v > 0) out[k] = v / total;
  }
  return out;
}

export function buildPreferenceProfile(
  library: MemberLibraryEntry[],
  metadataByAppId: Map<number, GameMetadataLite>,
): PreferenceProfile {
  const genreRaw: Record<string, number> = {};
  const tagRaw: Record<string, number> = {};
  let coopRaw = 0;
  let pvpRaw = 0;
  let mmoRaw = 0;

  for (const entry of library) {
    const meta = metadataByAppId.get(entry.appId);
    if (!meta) continue;

    const hours = entry.playtimeForever / 60;
    const recency = recencyWeight(entry.playtime2Weeks, entry.playtimeForever);
    const weight = Math.log2(1 + hours) * recency;
    if (weight <= 0) continue;

    // Genre contribution
    for (const g of meta.genres) {
      genreRaw[g.description] = (genreRaw[g.description] ?? 0) + weight;
    }

    // Tag contribution — normalise per-game by vote sum
    const tagVoteSum = meta.tags.reduce((s, t) => s + t.count, 0);
    if (tagVoteSum > 0) {
      for (const t of meta.tags) {
        const share = t.count / tagVoteSum;
        tagRaw[t.name] = (tagRaw[t.name] ?? 0) + weight * share;
      }
    }

    // Multiplayer mode signal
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
  }

  const modeTotal = coopRaw + pvpRaw + mmoRaw;
  const multiplayerMode =
    modeTotal > 0
      ? {
          coop: coopRaw / modeTotal,
          pvp: pvpRaw / modeTotal,
          mmo: mmoRaw / modeTotal,
        }
      : { coop: 0, pvp: 0, mmo: 0 };

  return {
    genreAffinity: normalize(genreRaw),
    tagAffinity: normalize(tagRaw),
    multiplayerMode,
  };
}
```

### Step 4: Run; expect pass

```bash
cd 'D:/Web Development/VennLobby' && npm test -- preference-profile
```
Expected: all tests pass. If the tag-normalisation test fails with a slightly off number, check the tag math by hand — the assertion uses a loose close-to (1 decimal place).

### Step 5: Commit

```bash
cd 'D:/Web Development/VennLobby' && git add src/lib/algorithm/preference-profile.ts src/lib/algorithm/preference-profile.test.ts && git commit -m "feat(algorithm): preference profile builder (genres, tags, multiplayer mode)"
```

---

## Task 4: Intersection Candidates + Near-Miss (TDD)

**Files:**
- Create: `D:\Web Development\VennLobby\src\lib\algorithm\candidates.ts`
- Create: `D:\Web Development\VennLobby\src\lib\algorithm\candidates.test.ts`

**Design:** `computeCandidates(members: MemberLibrary[], metadataByAppId: Map<...>)`. Returns:
- `candidates`: `appId` is owned by ALL members AND `isMultiplayer(meta.categories)` is true.
- `nearMisses`: `appId` is owned by exactly `(n - 1)` members, regardless of multiplayer filter. Includes `missingSteamIds`. Always returns the top 3 by total playtime across owners. No multiplayer filter (a user might want to buy Portal 2 single-player too).

Games with no metadata in the index are excluded from candidates (we can't classify them) but CAN appear in near-misses (their multiplayer-ness is unknown but the "someone's missing this" signal is still useful).

Actually wait: for near-misses without metadata, we'd still need `appId` at minimum. Since near-misses are indexed by `appId`, and the DB upserts a row whenever library/squad fetch sees an appId, there should always be SOME metadata row (at minimum, name). If it's fully missing (edge case), include the near-miss anyway — the endpoint can gracefully handle it.

### Step 1: Write failing tests

Write `src/lib/algorithm/candidates.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { computeCandidates } from './candidates';
import type { MemberLibrary, GameMetadataLite } from './types';

function lib(steamId: string, appIds: number[], playtimes: number[] = []): MemberLibrary {
  return {
    steamId,
    games: appIds.map((id, i) => ({
      appId: id,
      playtimeForever: playtimes[i] ?? 600,
      playtime2Weeks: 0,
    })),
  };
}

function mdMap(entries: GameMetadataLite[]): Map<number, GameMetadataLite> {
  return new Map(entries.map((e) => [e.appId, e]));
}

describe('computeCandidates', () => {
  it('returns empty candidates and near-misses for a single-member squad', () => {
    const members = [lib('A', [1, 2, 3])];
    const result = computeCandidates(members, mdMap([]));
    expect(result.candidates).toEqual([]);
    expect(result.nearMisses).toEqual([]);
  });

  it('finds games owned by all members', () => {
    const members = [
      lib('A', [1, 2, 3]),
      lib('B', [2, 3, 4]),
      lib('C', [2, 3]),
    ];
    const meta = mdMap([
      { appId: 2, genres: [], categories: [{ id: 1, description: 'Multi-player' }], tags: [], metacriticScore: null },
      { appId: 3, genres: [], categories: [{ id: 9, description: 'Co-op' }], tags: [], metacriticScore: null },
    ]);
    const result = computeCandidates(members, meta);
    expect(result.candidates.map((c) => c.appId).sort()).toEqual([2, 3]);
  });

  it('filters candidates to multiplayer-capable only', () => {
    const members = [lib('A', [1, 2]), lib('B', [1, 2])];
    const meta = mdMap([
      {
        appId: 1,
        genres: [],
        categories: [{ id: 2, description: 'Single-player' }], // NOT multiplayer
        tags: [],
        metacriticScore: null,
      },
      {
        appId: 2,
        genres: [],
        categories: [{ id: 1, description: 'Multi-player' }],
        tags: [],
        metacriticScore: null,
      },
    ]);
    const result = computeCandidates(members, meta);
    expect(result.candidates.map((c) => c.appId)).toEqual([2]);
  });

  it('excludes candidates with no metadata (cannot classify multiplayer)', () => {
    const members = [lib('A', [1]), lib('B', [1])];
    const result = computeCandidates(members, mdMap([]));
    expect(result.candidates).toEqual([]);
  });

  it('finds near-misses: games owned by exactly n-1 members', () => {
    const members = [
      lib('A', [1, 2, 3], [600, 600, 600]),
      lib('B', [1, 3],    [300, 300]),       // missing 2
      lib('C', [1, 2],    [120, 120]),       // missing 3
    ];
    const result = computeCandidates(members, mdMap([]));
    const byAppId = new Map(result.nearMisses.map((nm) => [nm.appId, nm]));
    expect(byAppId.get(2)?.missingSteamIds).toEqual(['B']);
    expect(byAppId.get(3)?.missingSteamIds).toEqual(['C']);
    expect(byAppId.get(1)).toBeUndefined(); // everyone owns it
  });

  it('ranks near-misses by total playtime across owners, top 3', () => {
    const members = [
      lib('A', [10, 20, 30, 40], [1000, 500, 200, 100]),
      lib('B', [10, 20, 30, 40], [1000, 500, 200, 100]),
      lib('C', [],               []),
    ];
    const result = computeCandidates(members, mdMap([]));
    // All 4 games are near-misses (missing from C). Top 3 by total playtime: 10, 20, 30.
    expect(result.nearMisses.map((nm) => nm.appId)).toEqual([10, 20, 30]);
  });

  it('does NOT filter near-misses by multiplayer category', () => {
    const members = [
      lib('A', [100]),
      lib('B', []),
    ];
    const meta = mdMap([
      { appId: 100, genres: [], categories: [{ id: 2, description: 'Single-player' }], tags: [], metacriticScore: null },
    ]);
    const result = computeCandidates(members, meta);
    expect(result.nearMisses.map((nm) => nm.appId)).toEqual([100]);
  });
});
```

### Step 2: Run; expect fail

```bash
cd 'D:/Web Development/VennLobby' && npm test -- candidates
```

### Step 3: Implement

Write `src/lib/algorithm/candidates.ts`:

```ts
import { isMultiplayer } from './multiplayer';
import type {
  Candidate,
  GameMetadataLite,
  MemberLibrary,
  NearMiss,
} from './types';

const NEAR_MISS_LIMIT = 3;

export function computeCandidates(
  members: MemberLibrary[],
  metadataByAppId: Map<number, GameMetadataLite>,
): { candidates: Candidate[]; nearMisses: NearMiss[] } {
  if (members.length < 2) {
    return { candidates: [], nearMisses: [] };
  }

  // Tally owners per appId
  const ownersByAppId = new Map<number, Set<string>>();
  const playtimeByAppId = new Map<number, number>();
  for (const m of members) {
    for (const g of m.games) {
      if (!ownersByAppId.has(g.appId)) ownersByAppId.set(g.appId, new Set());
      ownersByAppId.get(g.appId)!.add(m.steamId);
      playtimeByAppId.set(
        g.appId,
        (playtimeByAppId.get(g.appId) ?? 0) + g.playtimeForever,
      );
    }
  }

  const n = members.length;
  const allSteamIds = new Set(members.map((m) => m.steamId));

  const candidates: Candidate[] = [];
  const nearMissesAll: Array<NearMiss & { totalPlaytime: number }> = [];

  for (const [appId, owners] of ownersByAppId.entries()) {
    if (owners.size === n) {
      // Full intersection: keep only if multiplayer-capable
      const meta = metadataByAppId.get(appId);
      if (meta && isMultiplayer(meta.categories)) {
        candidates.push({ appId });
      }
    } else if (owners.size === n - 1) {
      // Near-miss: who's missing?
      const missingSteamIds: string[] = [];
      for (const id of allSteamIds) {
        if (!owners.has(id)) missingSteamIds.push(id);
      }
      nearMissesAll.push({
        appId,
        missingSteamIds,
        totalPlaytime: playtimeByAppId.get(appId) ?? 0,
      });
    }
  }

  nearMissesAll.sort((a, b) => b.totalPlaytime - a.totalPlaytime);
  const nearMisses = nearMissesAll
    .slice(0, NEAR_MISS_LIMIT)
    .map(({ appId, missingSteamIds }) => ({ appId, missingSteamIds }));

  return { candidates, nearMisses };
}
```

### Step 4: Run; expect pass

```bash
cd 'D:/Web Development/VennLobby' && npm test -- candidates
```
Expected: all tests pass.

### Step 5: Commit

```bash
cd 'D:/Web Development/VennLobby' && git add src/lib/algorithm/candidates.ts src/lib/algorithm/candidates.test.ts && git commit -m "feat(algorithm): intersection candidates + top-3 near misses"
```

---

## Task 5: Six-Component Scoring (TDD)

**Files:**
- Create: `D:\Web Development\VennLobby\src\lib\algorithm\group-score.ts`
- Create: `D:\Web Development\VennLobby\src\lib\algorithm\group-score.test.ts`

**Design:** Pure function. Each of the six components is a separate exported helper (so Session 9 can inspect them for "why this match" prose). The main function `scoreCandidates(candidates, members, profiles, metadataByAppId, weights?)` returns a sorted array of `ScoredGame` with a full breakdown.

Parameters:
- `candidates: Candidate[]` — from Task 4
- `members: MemberLibrary[]` — per-member libraries (so we can look up per-user playtime on the candidate)
- `profiles: Map<string, PreferenceProfile>` — steamId → profile from Task 3
- `metadataByAppId: Map<number, GameMetadataLite>`
- `weights?: ScoringWeights` — defaults to `DEFAULT_SCORING_WEIGHTS`

`scoreCandidates` returns candidates sorted by `matchPercent` desc.

### Step 1: Write failing tests

Write `src/lib/algorithm/group-score.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import {
  scoreCandidates,
  genreCompatibility,
  collectivePlaytimeSignal,
  recencyBonus,
  engagementBalance,
  noveltyFactor,
  qualityFloor,
} from './group-score';
import type {
  Candidate,
  GameMetadataLite,
  MemberLibrary,
  PreferenceProfile,
} from './types';

function meta(
  appId: number,
  opts: Partial<GameMetadataLite> = {},
): GameMetadataLite {
  return {
    appId,
    genres: opts.genres ?? [],
    categories: opts.categories ?? [],
    tags: opts.tags ?? [],
    metacriticScore: opts.metacriticScore ?? null,
  };
}

function profile(
  genres: Record<string, number> = {},
  tags: Record<string, number> = {},
): PreferenceProfile {
  return {
    genreAffinity: genres,
    tagAffinity: tags,
    multiplayerMode: { coop: 0, pvp: 0, mmo: 0 },
  };
}

describe('genreCompatibility', () => {
  it('returns 0 when no genre overlap', () => {
    const m = meta(1, { genres: [{ id: '1', description: 'Action' }] });
    const p = profile({ Strategy: 1 });
    expect(genreCompatibility(m, [p])).toBe(0);
  });

  it('averages across members', () => {
    const m = meta(1, { genres: [{ id: '1', description: 'Action' }] });
    const p1 = profile({ Action: 0.8 });
    const p2 = profile({ Action: 0.2 });
    // Per-user combined = 0.5 * genreFit + 0.5 * tagFit (tagFit = 0).
    // So combined_1 = 0.4, combined_2 = 0.1. Average = 0.25.
    expect(genreCompatibility(m, [p1, p2])).toBeCloseTo(0.25, 3);
  });

  it('blends genre + tag affinity 50/50', () => {
    const m = meta(1, {
      genres: [{ id: '1', description: 'Action' }],
      tags: [{ name: 'MOBA', count: 100 }],
    });
    const p = profile({ Action: 1 }, { MOBA: 1 });
    // combined = 0.5 * 1 + 0.5 * 1 = 1.0
    expect(genreCompatibility(m, [p])).toBeCloseTo(1, 3);
  });

  it('uses only the top 10 tags by count', () => {
    // 11 tags; the 11th should be ignored
    const tags = Array.from({ length: 11 }, (_, i) => ({ name: `Tag${i}`, count: 100 - i }));
    const m = meta(1, { tags });
    // user has affinity for Tag10 (the 11th tag, NOT in top 10)
    const p = profile({}, { Tag10: 1.0 });
    // genreFit = 0, tagFit = 0 (user's affinity tag is outside top-10). combined = 0.
    expect(genreCompatibility(m, [p])).toBe(0);
  });
});

describe('collectivePlaytimeSignal', () => {
  it('returns 0 when no users played the game', () => {
    const members: MemberLibrary[] = [
      { steamId: 'A', games: [] },
      { steamId: 'B', games: [] },
    ];
    expect(collectivePlaytimeSignal(1, members, 10)).toBe(0);
  });

  it('returns rawScore / poolMax', () => {
    const members: MemberLibrary[] = [
      { steamId: 'A', games: [{ appId: 1, playtimeForever: 6000, playtime2Weeks: 0 }] }, // 100 hrs
      { steamId: 'B', games: [{ appId: 1, playtimeForever: 6000, playtime2Weeks: 0 }] },
    ];
    // rawScore = log2(101) * 2 ≈ 13.32, poolMax = 13.32 → 1.0
    expect(collectivePlaytimeSignal(1, members, 13.32)).toBeCloseTo(1, 2);
  });
});

describe('recencyBonus', () => {
  it('max across members, divided by 2.0', () => {
    const members: MemberLibrary[] = [
      { steamId: 'A', games: [{ appId: 1, playtimeForever: 100, playtime2Weeks: 0 }] }, // played → 1.0
      { steamId: 'B', games: [{ appId: 1, playtimeForever: 100, playtime2Weeks: 10 }] }, // recent → 2.0
    ];
    expect(recencyBonus(1, members)).toBeCloseTo(1.0, 3); // max(1, 2)/2 = 1
  });

  it('handles member with game not in library', () => {
    const members: MemberLibrary[] = [
      { steamId: 'A', games: [{ appId: 1, playtimeForever: 0, playtime2Weeks: 0 }] }, // never
      { steamId: 'B', games: [] }, // doesn't own
    ];
    expect(recencyBonus(1, members)).toBeCloseTo(0.025, 3); // 0.05/2
  });
});

describe('engagementBalance', () => {
  it('returns 0 when no member has playtime', () => {
    const members: MemberLibrary[] = [
      { steamId: 'A', games: [{ appId: 1, playtimeForever: 0, playtime2Weeks: 0 }] },
      { steamId: 'B', games: [{ appId: 1, playtimeForever: 0, playtime2Weeks: 0 }] },
    ];
    expect(engagementBalance(1, members)).toBe(0);
  });

  it('returns 1 when all members have equal playtime', () => {
    const members: MemberLibrary[] = [
      { steamId: 'A', games: [{ appId: 1, playtimeForever: 600, playtime2Weeks: 0 }] },
      { steamId: 'B', games: [{ appId: 1, playtimeForever: 600, playtime2Weeks: 0 }] },
    ];
    expect(engagementBalance(1, members)).toBeCloseTo(1, 3);
  });

  it('penalises lopsided distributions', () => {
    const members: MemberLibrary[] = [
      { steamId: 'A', games: [{ appId: 1, playtimeForever: 10000, playtime2Weeks: 0 }] },
      { steamId: 'B', games: [{ appId: 1, playtimeForever: 0, playtime2Weeks: 0 }] },
    ];
    // mean=5000, std=5000, cv=1.0 → score = 0
    expect(engagementBalance(1, members)).toBeCloseTo(0, 3);
  });
});

describe('noveltyFactor', () => {
  it('returns 1 when no member has any playtime anywhere (edge case)', () => {
    const members: MemberLibrary[] = [
      { steamId: 'A', games: [{ appId: 1, playtimeForever: 0, playtime2Weeks: 0 }] },
    ];
    expect(noveltyFactor(1, members)).toBe(1);
  });

  it('returns close to 1 when game is a tiny fraction of each user total', () => {
    const members: MemberLibrary[] = [
      {
        steamId: 'A',
        games: [
          { appId: 1, playtimeForever: 60, playtime2Weeks: 0 }, // 1 hr on target
          { appId: 2, playtimeForever: 59400, playtime2Weeks: 0 }, // 990 hrs elsewhere
        ],
      },
    ];
    // frac = 1/991 ≈ 0.001 → novelty = 1 - 0.001 ≈ 0.999
    expect(noveltyFactor(1, members)).toBeGreaterThan(0.99);
  });

  it('returns 0 when game is everyone\'s entire library', () => {
    const members: MemberLibrary[] = [
      { steamId: 'A', games: [{ appId: 1, playtimeForever: 6000, playtime2Weeks: 0 }] },
      { steamId: 'B', games: [{ appId: 1, playtimeForever: 6000, playtime2Weeks: 0 }] },
    ];
    // frac = 1.0 for both → novelty = 0
    expect(noveltyFactor(1, members)).toBeCloseTo(0, 3);
  });
});

describe('qualityFloor', () => {
  it('uses metacritic/100 when available', () => {
    expect(qualityFloor(meta(1, { metacriticScore: 90 }))).toBeCloseTo(0.9, 3);
    expect(qualityFloor(meta(1, { metacriticScore: 50 }))).toBeCloseTo(0.5, 3);
  });

  it('uses 0.7 default when metacritic is null', () => {
    expect(qualityFloor(meta(1, { metacriticScore: null }))).toBe(0.7);
  });

  it('clamps metacritic >100 (defensive)', () => {
    expect(qualityFloor(meta(1, { metacriticScore: 150 }))).toBe(1);
  });
});

describe('scoreCandidates', () => {
  it('returns empty array when candidates is empty', () => {
    const result = scoreCandidates([], [], new Map(), new Map());
    expect(result).toEqual([]);
  });

  it('returns ranked list sorted by matchPercent desc', () => {
    const candidates: Candidate[] = [{ appId: 1 }, { appId: 2 }];
    const members: MemberLibrary[] = [
      {
        steamId: 'A',
        games: [
          { appId: 1, playtimeForever: 6000, playtime2Weeks: 10 },
          { appId: 2, playtimeForever: 60, playtime2Weeks: 0 },
        ],
      },
    ];
    const profiles = new Map([
      ['A', profile({ Action: 1 })],
    ]);
    const metadataByAppId = new Map<number, GameMetadataLite>([
      [1, meta(1, {
        genres: [{ id: '1', description: 'Action' }],
        categories: [{ id: 9, description: 'Co-op' }],
        metacriticScore: 90,
      })],
      [2, meta(2, {
        genres: [{ id: '99', description: 'Puzzle' }], // user has no affinity
        categories: [{ id: 9, description: 'Co-op' }],
        metacriticScore: 40,
      })],
    ]);
    const result = scoreCandidates(candidates, members, profiles, metadataByAppId);
    expect(result.length).toBe(2);
    expect(result[0].appId).toBe(1);
    expect(result[0].matchPercent).toBeGreaterThan(result[1].matchPercent);
  });

  it('includes full breakdown per scored game', () => {
    const candidates: Candidate[] = [{ appId: 1 }];
    const members: MemberLibrary[] = [
      { steamId: 'A', games: [{ appId: 1, playtimeForever: 600, playtime2Weeks: 0 }] },
    ];
    const profiles = new Map([['A', profile({ Action: 1 })]]);
    const metadataByAppId = new Map<number, GameMetadataLite>([
      [1, meta(1, {
        genres: [{ id: '1', description: 'Action' }],
        categories: [{ id: 1, description: 'Multi-player' }],
        metacriticScore: 80,
      })],
    ]);
    const result = scoreCandidates(candidates, members, profiles, metadataByAppId);
    expect(result[0].breakdown.genreCompatibility).toBeGreaterThan(0);
    expect(result[0].breakdown.qualityFloor).toBe(0.8);
    expect(result[0].breakdown.collectivePlaytime).toBe(1); // only candidate in pool
    expect(result[0].matchPercent).toBeGreaterThan(0);
    expect(result[0].matchPercent).toBeLessThanOrEqual(100);
  });

  it('uses custom weights when provided', () => {
    const candidates: Candidate[] = [{ appId: 1 }];
    const members: MemberLibrary[] = [
      { steamId: 'A', games: [{ appId: 1, playtimeForever: 600, playtime2Weeks: 0 }] },
    ];
    const profiles = new Map([['A', profile({ Action: 1 })]]);
    const metadataByAppId = new Map<number, GameMetadataLite>([
      [1, meta(1, {
        genres: [{ id: '1', description: 'Action' }],
        categories: [{ id: 1, description: 'Multi-player' }],
        metacriticScore: 0,
      })],
    ]);
    // Weight everything on qualityFloor; metacritic=0 → score ≈ 0
    const result = scoreCandidates(candidates, members, profiles, metadataByAppId, {
      genreCompatibility: 0,
      collectivePlaytime: 0,
      recencyBonus: 0,
      engagementBalance: 0,
      noveltyFactor: 0,
      qualityFloor: 1,
    });
    expect(result[0].matchPercent).toBe(0);
  });
});
```

### Step 2: Run; expect fail

```bash
cd 'D:/Web Development/VennLobby' && npm test -- group-score
```

### Step 3: Implement

Write `src/lib/algorithm/group-score.ts`:

```ts
import { recencyWeight, RECENCY_RECENT } from './recency';
import {
  DEFAULT_SCORING_WEIGHTS,
  type Candidate,
  type GameMetadataLite,
  type MemberLibrary,
  type PreferenceProfile,
  type ScoreBreakdown,
  type ScoredGame,
  type ScoringWeights,
} from './types';

const TOP_TAG_COUNT = 10;

function clamp01(x: number): number {
  if (!Number.isFinite(x)) return 0;
  if (x < 0) return 0;
  if (x > 1) return 1;
  return x;
}

export function genreCompatibility(
  meta: GameMetadataLite,
  profiles: PreferenceProfile[],
): number {
  if (profiles.length === 0) return 0;
  const topTags = [...meta.tags].sort((a, b) => b.count - a.count).slice(0, TOP_TAG_COUNT);
  let sum = 0;
  for (const p of profiles) {
    let genreFit = 0;
    for (const g of meta.genres) {
      genreFit += p.genreAffinity[g.description] ?? 0;
    }
    let tagFit = 0;
    for (const t of topTags) {
      tagFit += p.tagAffinity[t.name] ?? 0;
    }
    const combined = 0.5 * genreFit + 0.5 * tagFit;
    sum += combined;
  }
  return clamp01(sum / profiles.length);
}

export function rawPlaytimeScore(
  appId: number,
  members: MemberLibrary[],
): number {
  let sum = 0;
  for (const m of members) {
    const g = m.games.find((x) => x.appId === appId);
    if (!g) continue;
    const hours = g.playtimeForever / 60;
    sum += Math.log2(1 + hours);
  }
  return sum;
}

export function collectivePlaytimeSignal(
  appId: number,
  members: MemberLibrary[],
  poolMax: number,
): number {
  const raw = rawPlaytimeScore(appId, members);
  if (poolMax <= 0) return 0;
  return clamp01(raw / poolMax);
}

export function recencyBonus(
  appId: number,
  members: MemberLibrary[],
): number {
  let max = 0;
  for (const m of members) {
    const g = m.games.find((x) => x.appId === appId);
    const w = g
      ? recencyWeight(g.playtime2Weeks, g.playtimeForever)
      : 0;
    if (w > max) max = w;
  }
  return clamp01(max / RECENCY_RECENT);
}

export function engagementBalance(
  appId: number,
  members: MemberLibrary[],
): number {
  const times = members.map((m) => {
    const g = m.games.find((x) => x.appId === appId);
    return g ? g.playtimeForever / 60 : 0;
  });
  const total = times.reduce((s, v) => s + v, 0);
  if (total === 0) return 0;
  const mean = total / times.length;
  const variance =
    times.reduce((s, v) => s + (v - mean) ** 2, 0) / times.length;
  const std = Math.sqrt(variance);
  const cv = std / mean;
  return clamp01(1 - cv);
}

export function noveltyFactor(
  appId: number,
  members: MemberLibrary[],
): number {
  let fracSum = 0;
  let countedMembers = 0;
  for (const m of members) {
    const total = m.games.reduce((s, g) => s + g.playtimeForever, 0);
    if (total <= 0) continue;
    const g = m.games.find((x) => x.appId === appId);
    const gameTime = g ? g.playtimeForever : 0;
    fracSum += gameTime / total;
    countedMembers++;
  }
  if (countedMembers === 0) return 1;
  return clamp01(1 - fracSum / countedMembers);
}

export function qualityFloor(meta: GameMetadataLite): number {
  const base = meta.metacriticScore !== null ? meta.metacriticScore / 100 : 0.7;
  return clamp01(base);
}

export function scoreCandidates(
  candidates: Candidate[],
  members: MemberLibrary[],
  profiles: Map<string, PreferenceProfile>,
  metadataByAppId: Map<number, GameMetadataLite>,
  weights: ScoringWeights = DEFAULT_SCORING_WEIGHTS,
): ScoredGame[] {
  if (candidates.length === 0) return [];

  const profileList = members
    .map((m) => profiles.get(m.steamId))
    .filter((p): p is PreferenceProfile => p !== undefined);

  // Pool max for collective playtime normalisation
  let poolMax = 0;
  for (const c of candidates) {
    const raw = rawPlaytimeScore(c.appId, members);
    if (raw > poolMax) poolMax = raw;
  }

  const scored: ScoredGame[] = [];
  for (const c of candidates) {
    const meta = metadataByAppId.get(c.appId);
    if (!meta) continue;
    const breakdown: ScoreBreakdown = {
      genreCompatibility: genreCompatibility(meta, profileList),
      collectivePlaytime: collectivePlaytimeSignal(c.appId, members, poolMax),
      recencyBonus: recencyBonus(c.appId, members),
      engagementBalance: engagementBalance(c.appId, members),
      noveltyFactor: noveltyFactor(c.appId, members),
      qualityFloor: qualityFloor(meta),
    };
    const total =
      weights.genreCompatibility * breakdown.genreCompatibility +
      weights.collectivePlaytime * breakdown.collectivePlaytime +
      weights.recencyBonus * breakdown.recencyBonus +
      weights.engagementBalance * breakdown.engagementBalance +
      weights.noveltyFactor * breakdown.noveltyFactor +
      weights.qualityFloor * breakdown.qualityFloor;
    scored.push({
      appId: c.appId,
      matchPercent: Math.round(clamp01(total) * 100),
      breakdown,
    });
  }

  scored.sort((a, b) => b.matchPercent - a.matchPercent);
  return scored;
}
```

### Step 4: Run; expect pass

```bash
cd 'D:/Web Development/VennLobby' && npm test -- group-score
```

### Step 5: Run full suite to verify no regression elsewhere

```bash
cd 'D:/Web Development/VennLobby' && npm test
```
Expected: all tests pass (existing 29 + new ones from Tasks 1-5).

### Step 6: Commit

```bash
cd 'D:/Web Development/VennLobby' && git add src/lib/algorithm/group-score.ts src/lib/algorithm/group-score.test.ts && git commit -m "feat(algorithm): six-component group match scoring"
```

---

## Task 6: Explain Sentence Builder (TDD)

**Files:**
- Create: `D:\Web Development\VennLobby\src\lib\algorithm\explain.ts`
- Create: `D:\Web Development\VennLobby\src\lib\algorithm\explain.test.ts`

**Design:** Takes a `ScoredGame` + its `GameMetadataLite` and returns a short, natural prose sentence summarising the top-2 score components. Examples:

- "All three of you have strong action-strategy affinity and play it regularly." (high genreCompatibility + high recencyBonus)
- "Your squad has 200+ combined hours in this with evenly-shared playtime." (high collectivePlaytime + high engagementBalance)
- "A well-reviewed novel pick nobody's overplayed yet." (high qualityFloor + high noveltyFactor)

Rules:
- Identify top-2 components by absolute breakdown value (not weighted contribution — weighted emphasises the 0.30 genre always; we want "what's actually strong for this game").
- Map each component to a phrase template.
- Join with "and" or ";" — English-readable.
- Always ends with a period.

Phrases (keep simple, British English):
- genreCompatibility ≥ 0.5: "matches your squad's tastes"; ≥ 0.2: "an okay genre fit"; else: "outside your usual genres"
- collectivePlaytime ≥ 0.7: "the squad has serious hours here"; ≥ 0.3: "you've all put some time in"; else: "barely touched by the squad"
- recencyBonus ≥ 0.8: "someone's played it in the last fortnight"; ≥ 0.5: "in regular rotation"; else: "hasn't been touched in a while"
- engagementBalance ≥ 0.7: "playtime is evenly spread"; ≥ 0.4: "fairly balanced engagement"; else: "one person dominates the playtime"
- noveltyFactor ≥ 0.9: "a fresh pick for the group"; ≥ 0.6: "not overplayed"; else: "might feel old hat"
- qualityFloor ≥ 0.85: "critically acclaimed"; ≥ 0.7: "well-reviewed"; else: "modest reviews"

### Step 1: Write failing tests

Write `src/lib/algorithm/explain.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { explainMatch } from './explain';
import type { ScoredGame } from './types';

function scored(
  breakdown: Partial<ScoredGame['breakdown']>,
  matchPercent = 80,
): ScoredGame {
  return {
    appId: 1,
    matchPercent,
    breakdown: {
      genreCompatibility: 0,
      collectivePlaytime: 0,
      recencyBonus: 0,
      engagementBalance: 0,
      noveltyFactor: 0,
      qualityFloor: 0,
      ...breakdown,
    },
  };
}

describe('explainMatch', () => {
  it('picks the top 2 components by raw breakdown value', () => {
    const out = explainMatch(
      scored({
        genreCompatibility: 0.9,
        collectivePlaytime: 0.2,
        recencyBonus: 0.8,
        qualityFloor: 0.1,
      }),
    );
    // Should mention genre (0.9) and recency (0.8), not playtime or quality
    expect(out.toLowerCase()).toContain('tastes');
    expect(out.toLowerCase()).toContain('fortnight');
  });

  it('ends with a period', () => {
    const out = explainMatch(
      scored({ genreCompatibility: 1, qualityFloor: 0.9 }),
    );
    expect(out).toMatch(/\.$/);
  });

  it('handles all-zero breakdown gracefully', () => {
    const out = explainMatch(scored({}, 0));
    expect(typeof out).toBe('string');
    expect(out.length).toBeGreaterThan(0);
  });

  it('uses "critically acclaimed" when qualityFloor ≥ 0.85', () => {
    const out = explainMatch(
      scored({ genreCompatibility: 0.9, qualityFloor: 0.95 }),
    );
    expect(out).toContain('critically acclaimed');
  });

  it('uses "one person dominates" phrasing for low engagementBalance as top-2', () => {
    const out = explainMatch(
      scored({ genreCompatibility: 0.9, engagementBalance: 0.1 }),
    );
    // When engagementBalance is in top-2 but its own value is low, phrase reflects that
    expect(out.toLowerCase()).toContain('dominates');
  });
});
```

### Step 2: Run; expect fail

```bash
cd 'D:/Web Development/VennLobby' && npm test -- explain
```

### Step 3: Implement

Write `src/lib/algorithm/explain.ts`:

```ts
import type { ScoreBreakdown, ScoredGame } from './types';

type ComponentKey = keyof ScoreBreakdown;

interface Threshold {
  min: number;
  phrase: string;
}

const PHRASES: Record<ComponentKey, Threshold[]> = {
  genreCompatibility: [
    { min: 0.5, phrase: "matches your squad's tastes" },
    { min: 0.2, phrase: 'an okay genre fit' },
    { min: 0, phrase: 'outside your usual genres' },
  ],
  collectivePlaytime: [
    { min: 0.7, phrase: 'the squad has serious hours here' },
    { min: 0.3, phrase: "you've all put some time in" },
    { min: 0, phrase: 'barely touched by the squad' },
  ],
  recencyBonus: [
    { min: 0.8, phrase: "someone's played it in the last fortnight" },
    { min: 0.5, phrase: 'in regular rotation' },
    { min: 0, phrase: "hasn't been touched in a while" },
  ],
  engagementBalance: [
    { min: 0.7, phrase: 'playtime is evenly spread' },
    { min: 0.4, phrase: 'fairly balanced engagement' },
    { min: 0, phrase: 'one person dominates the playtime' },
  ],
  noveltyFactor: [
    { min: 0.9, phrase: 'a fresh pick for the group' },
    { min: 0.6, phrase: 'not overplayed' },
    { min: 0, phrase: 'might feel old hat' },
  ],
  qualityFloor: [
    { min: 0.85, phrase: 'critically acclaimed' },
    { min: 0.7, phrase: 'well-reviewed' },
    { min: 0, phrase: 'modest reviews' },
  ],
};

function phraseFor(key: ComponentKey, value: number): string {
  const thresholds = PHRASES[key];
  for (const t of thresholds) {
    if (value >= t.min) return t.phrase;
  }
  return thresholds[thresholds.length - 1].phrase;
}

export function explainMatch(scored: ScoredGame): string {
  const entries = (Object.entries(scored.breakdown) as Array<[ComponentKey, number]>)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2);

  if (entries.length === 0) return 'No match data available.';

  const phrases = entries.map(([key, value]) => phraseFor(key, value));
  if (phrases.length === 1) return capitalise(phrases[0]) + '.';
  return capitalise(phrases[0]) + ' and ' + phrases[1] + '.';
}

function capitalise(s: string): string {
  if (s.length === 0) return s;
  return s[0].toUpperCase() + s.slice(1);
}
```

### Step 4: Run; expect pass

```bash
cd 'D:/Web Development/VennLobby' && npm test -- explain
```
Expected: all tests pass.

### Step 5: Run full suite

```bash
cd 'D:/Web Development/VennLobby' && npm test
```
Expected: all tests pass. Total: existing 29 + rate-limiter 4 unchanged + steam-store 8 unchanged + steam-spy 7 unchanged + enrichment 10 unchanged + new tests (recency 4 + multiplayer ~10 + preference-profile 9 + candidates 7 + group-score ~15 + explain 5 ≈ 50). Expect about 79 total.

### Step 6: Commit

```bash
cd 'D:/Web Development/VennLobby' && git add src/lib/algorithm/explain.ts src/lib/algorithm/explain.test.ts && git commit -m "feat(algorithm): human-readable 'why this match' explain builder"
```

---

## Task 7: Agent Docs + Session Commit

**Files:**
- Create: `D:\Web Development\VennLobby\agent_docs\algorithm.md`
- Modify: `D:\Web Development\VennLobby\agent_docs\architecture.md`

### Step 1: Write new `agent_docs/algorithm.md`

Write this content:

```md
# Algorithm reference

Session 8 ships the pure-function algorithm core. Session 9 will wire it into
`POST /api/recommend`.

## Modules

All under `src/lib/algorithm/`:

| Module | Purpose |
|---|---|
| `types.ts` | Shared types: `PreferenceProfile`, `ScoringWeights`, `ScoredGame`, `MemberLibrary`, etc. Exports `DEFAULT_SCORING_WEIGHTS`. |
| `recency.ts` | `recencyWeight(playtime2Weeks, playtimeForever)` returns 2.0 / 1.0 / 0.05 (recent / played / never). |
| `multiplayer.ts` | `isMultiplayer(categories)`, `classifyMode(categories, tags)`. Exports category-id sets and `MMO_TAG_NAME`. |
| `preference-profile.ts` | `buildPreferenceProfile(library, metadataByAppId)` → `PreferenceProfile`. Log-weighted by playtime, × recency factor, per-game-normalised tag counts. |
| `candidates.ts` | `computeCandidates(members, metadataByAppId)` → `{ candidates, nearMisses }`. Candidates are multiplayer-only; top 3 near-misses are always returned regardless of multiplayer filter. |
| `group-score.ts` | `scoreCandidates(candidates, members, profiles, metadataByAppId, weights?)` → ranked `ScoredGame[]`. Exports each of the 6 component functions so callers can introspect individual signals. |
| `explain.ts` | `explainMatch(scored)` → short English prose about the top 2 components. |

## Formulas

### Preference profile (per user)

```
for each game g in library with metadata:
  hours = playtime_forever / 60
  recency = recencyWeight(...)
  weight = log2(1 + hours) × recency
  genreRaw[g.genre] += weight
  tagRaw[t.name]   += weight × (t.count / sum(g.tags.counts))
  if coop category: coopRaw += weight
  if pvp category:  pvpRaw  += weight
  if "Massively Multiplayer" tag: mmoRaw += weight

genreAffinity = normalise(genreRaw)   // sum → 1
tagAffinity   = normalise(tagRaw)
multiplayerMode = split of (coopRaw, pvpRaw, mmoRaw)
```

### Six-component score (per candidate)

| Component | Weight | Formula |
|---|---|---|
| Genre Compatibility | 0.30 | Mean over users of `0.5 × genreFit + 0.5 × tagFit` (top 10 tags only) |
| Collective Playtime | 0.20 | `sum log2(1+hrs)` / poolMax |
| Recency Bonus | 0.15 | max recency across squad / 2.0 |
| Engagement Balance | 0.15 | `1 - CV(per-user hours)` |
| Novelty Factor | 0.10 | `1 - mean(game_hours / user_total_hours)` |
| Quality Floor | 0.10 | `metacritic/100` (default 0.7) |

Total × 100 = `matchPercent`.

## Deferred vs PLAN.md

- **6-bucket recency** (2 weeks → never) → **3 buckets** (Steam doesn't give per-game last-played on GetOwnedGames)
- **Completion boost** (×1.3 if playtime > SteamSpy median) → deferred (requires median column)
- **Recently-released boost** (×1.2 if <6 mo) → deferred (requires release date parsing)
- **Geometric mean** for genre compatibility → arithmetic mean (more forgiving, clearer explanation)
```

### Step 2: Update `agent_docs/architecture.md`

**Edit A — Progress section.** Replace:

```md
## Progress

Phase 0, 1, 2 complete. Phase 3 complete: Store API enrichment (Session 6) +
SteamSpy tag enrichment + pre-seed script (Session 7). Phase 4 scoring
algorithm next — see `docs/PLAN.md`.
```

with:

```md
## Progress

Phase 0, 1, 2 complete. Phase 3 complete (Sessions 6-7). Phase 4 in progress:
algorithm core complete (Session 8, pure-function library); `/api/recommend`
endpoint + edge-case handling next (Session 9). See `agent_docs/algorithm.md`
for module reference.
```

**Edit B — Directory map.** In the `src/lib/` section, add an `algorithm/` sub-directory listing. Add after the `steam-store.ts` line:

```md
│   └── algorithm/
│       ├── candidates.ts      Intersection filter + near-miss detection
│       ├── explain.ts         "Why this match" prose generator
│       ├── group-score.ts     Six-component group match score
│       ├── multiplayer.ts     Category/tag classification
│       ├── preference-profile.ts   Per-user genre/tag/mode affinity
│       ├── recency.ts         Recency weight (2.0 / 1.0 / 0.05)
│       └── types.ts           Shared algorithm types
```

Note: this changes the `└──` on the line before to `├──` since `algorithm/` now terminates the `src/lib/` list. Adjust accordingly when editing.

### Step 3: Commit

```bash
cd 'D:/Web Development/VennLobby' && git add agent_docs/algorithm.md agent_docs/architecture.md && git commit -m "docs(agent-docs): Session 8 — algorithm core reference"
```

### Step 4: Verify

```bash
cd 'D:/Web Development/VennLobby' && git status && git log --oneline -8
```

Expected: working tree clean, 7 commits ahead of the branch base.

---

## Self-Review

**Spec coverage (Session 8 scope):**
- ✅ Types, recency helper, multiplayer classification (Tasks 1-2)
- ✅ Preference profile builder (Task 3)
- ✅ Intersection candidates + top-3 near-misses (Task 4)
- ✅ Six-component scoring with default weights (Task 5)
- ✅ Explain sentence builder (Task 6)
- ✅ Agent docs (Task 7)
- ⏸ `/api/recommend` endpoint — Session 9
- ⏸ Edge case: empty intersection discovery mode — Session 9
- ⏸ Top-10 pagination cap — Session 9
- ⏸ `squad_sessions` table usage — Phase 5

**Placeholder scan:** None. Every task has concrete code, exact tests, and complete commands.

**Type consistency:**
- `MemberLibrary` (Tasks 3, 4, 5) consistent: `{ steamId, games: MemberLibraryEntry[] }`.
- `MemberLibraryEntry` = `{ appId, playtimeForever, playtime2Weeks }` with playtime in MINUTES. All consumers divide by 60 to get hours.
- `PreferenceProfile` = `{ genreAffinity, tagAffinity, multiplayerMode }`. `multiplayerMode` = `{ coop, pvp, mmo }` (numbers, not booleans).
- `GameMetadataLite.metacriticScore: number | null` — matches DB schema.
- `Candidate` = `{ appId }` (deliberately minimal; scoring re-fetches metadata as needed).
- `ScoredGame.breakdown` and `ScoreBreakdown` type match (same six keys).
- `recencyWeight` signature takes `(playtime2Weeks, playtimeForever)` in that order consistently.

**Risks:**
1. The preference-profile test uses `toBeCloseTo` with loose precision (1 decimal) on a tag-normalization assertion. If the tag math drift is more than that, the test will be misleading. Mitigated by the other, tighter assertions in the same test.
2. `scoreCandidates`' pool-max normalisation for collective playtime depends on ALL candidates being present in `members`. If a `Candidate` is missing from every member's games (shouldn't happen, but defensive), its `rawPlaytimeScore` is 0, so it won't dominate. Safe.
3. The explain sentences are English-only; localisation is out of scope per CLAUDE.md ("British English in user-facing strings").

---

**Plan complete and saved to `docs/superpowers/plans/2026-04-19-phase-4-algorithm-core.md`.** Two execution options:

**1. Subagent-Driven (recommended)** — I dispatch a fresh subagent per task, review between tasks, fast iteration.

**2. Inline Execution** — Execute tasks in this session using executing-plans, batch execution with checkpoints.

**Which approach?**
