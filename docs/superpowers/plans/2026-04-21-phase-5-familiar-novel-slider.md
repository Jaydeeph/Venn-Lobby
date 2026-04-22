# Phase 5 (Session 11) — Familiar↔Novel Slider + Scoring Rebalance Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the "unplayed gems get buried" bias in the recommendation scoring by (a) correcting the `engagementBalance` zero-default that actively penalises unplayed games, (b) rebalancing `DEFAULT_SCORING_WEIGHTS` to weight Genre Compatibility and Novelty Factor more heavily, and (c) exposing a Familiar↔Novel slider on `/squad/ready` that lets users push results toward either "games we already play together" or "fresh picks in our taste."

**Architecture:** Two pure-function edits in `src/lib/algorithm/` — one-line bug fix in `engagementBalance`, and weight-number changes in `types.ts`. Both endpoints (`/api/recommend` and `/api/sessions`) gain an optional `weights: ScoringWeights` field in the request body, threaded through `computeRecommendation` into `scoreCandidates`. Client renders a debounced slider on `/squad/ready` that maps 0–1 to a weight dictionary and passes it to both queries. No schema changes, no new dependencies.

**Tech Stack:** Same as Sessions 8–10. TypeScript, vitest, Next.js 16 App Router, Drizzle ORM, React Query.

---

## Scope boundary

**In scope (Session 11):**
- `engagementBalance` returns **1.0** when nobody has played the game (not 0). An unplayed game can't be one-person-dominated.
- `DEFAULT_SCORING_WEIGHTS` rebalance: Genre 0.30→0.35, Novelty 0.10→0.20, Playtime 0.20→0.15, Recency 0.15→0.10, Engagement 0.15→0.10, Quality unchanged. Sum stays 1.0.
- Regression test: an unplayed-but-great-fit Metacritic-95 candidate scores ≥70% match.
- `POST /api/recommend` and `POST /api/sessions` accept optional `weights: ScoringWeights` in the request body. Threaded through `computeRecommendation → scoreCandidates`.
- `/squad/ready` renders a Familiar↔Novel slider. Value 0 = max familiar, 1 = max novel, 0.5 = baseline. Slider → weights via a fixed curve. Debounced (300ms) refetch.
- Shared session persistence (from Session 10) stores the frozen results computed under the creator's slider position.
- Agent docs updates (algorithm.md weights table, CLAUDE.md Algorithm Reference section).

**Out of scope (future sessions):**
- Filter/sort controls (Session 12).
- Responsive layout polish (Session 12).
- Completion boost (×1.3 if playtime > SteamSpy median) — still needs SteamSpy median column.
- Recently-released boost (×1.2 if <6 months) — still needs date-string parsing.
- Discovery mode for empty-intersection squads — Phase 4.5.

---

## File Structure

**Modified files:**

| File | What changes |
|---|---|
| `src/lib/algorithm/group-score.ts` | `engagementBalance` returns 1.0 (not 0) when total playtime is 0. Single-line change with explanatory comment. |
| `src/lib/algorithm/group-score.test.ts` | Update the existing "returns 0 when no member has playtime" test to "returns 1 when no member has playtime". Add new regression test: unplayed-but-great-fit ≥70%. Add direct scoreCandidates integration test with slider-end weight fixtures. |
| `src/lib/algorithm/types.ts` | `DEFAULT_SCORING_WEIGHTS` rebalanced per the scope block above. |
| `src/lib/recommend-service.ts` | `computeRecommendation` gains optional third argument `weights?: ScoringWeights`. Passes to `scoreCandidates`. |
| `src/app/api/recommend/route.ts` | Validate optional `weights` field on the body, forward to `computeRecommendation`. |
| `src/app/api/sessions/route.ts` | Same validation + forward. |
| `src/app/squad/ready/page.tsx` | Add slider state, derive weights via `weightsForFamiliarity`, pass to `recommend` query + `shareMutation`. Debounce refetch (300ms). |
| `agent_docs/algorithm.md` | Update weights table, add slider section. |
| `CLAUDE.md` | Update the "Algorithm Reference" section's weight list. |

**No new files.** Everything fits into existing modules.

---

## Design notes

**Why `engagementBalance === 1.0` for unplayed:** An unplayed game has no per-user playtime variance. Returning 0 treats that as "maximally lopsided," which actively penalises unknown engagement. Returning 1.0 says "no evidence of one-person dominance" — consistent with the algorithm's other unplayed-game handling (`noveltyFactor` returns 1.0 for the same case). 0.5 was considered but rejected because it misrepresents "unknown" as "middling imbalance."

**Rebalance rationale:** Original weights put 50% of the score on playtime-dependent components (Playtime 0.20 + Recency 0.15 + Engagement 0.15). An unplayed-but-perfect-fit game capped around 50% match, while already-played favourites could clear 90%. The rebalance cuts playtime-dependent weight to 35% and pushes 15% into Novelty + Genre. Under the new weights, a genre-perfect Metacritic-95 unplayed game scores ~75% match — competitive with established favourites without replacing them.

**Slider curve:** Symmetric around `slider=0.5` (default). Each endpoint shifts at most 0.15 of weight between Novelty and Playtime+Recency. Formula:

```
delta = (slider - 0.5) * 0.15    // -0.075 at slider=0, +0.075 at slider=1
weights = {
  genreCompatibility: 0.35,       // unchanged by slider
  collectivePlaytime: 0.15 - delta * 0.5,
  recencyBonus:        0.10 - delta * 0.5,
  engagementBalance:   0.10,       // unchanged by slider
  noveltyFactor:       0.20 + delta,
  qualityFloor:        0.10,       // unchanged by slider
}
```

Check: at `slider=0` (max familiar) → Playtime 0.1875, Recency 0.1375, Novelty 0.125. Sum = 1.0. At `slider=1` (max novel) → Playtime 0.1125, Recency 0.0625, Novelty 0.275. Sum = 1.0. At `slider=0.5` → baseline. Sum = 1.0. All three totals verified arithmetically.

**Why the slider doesn't touch Genre or Quality:** Both are taste-neutral. A group's genre affinity doesn't change because they want more/less familiar picks. Quality is a floor, not a preference knob. Keeping them constant means the slider's two extremes are meaningfully different — all the reshuffling happens in the played-vs-novel axis.

---

## Task 1: Fix `engagementBalance` zero-total default

**Files:**
- Modify: `D:\Web Development\VennLobby\src\lib\algorithm\group-score.ts`
- Modify: `D:\Web Development\VennLobby\src\lib\algorithm\group-score.test.ts`

**Why first:** Cleanest isolated fix. Lands its own commit so the subsequent rebalance doesn't conflate two changes.

### Step 1: Update the existing test

In `src/lib/algorithm/group-score.test.ts`, find the test at line ~133:

```ts
  it('returns 0 when no member has playtime', () => {
    const members: MemberLibrary[] = [
      { steamId: 'A', games: [{ appId: 1, playtimeForever: 0, playtime2Weeks: 0 }] },
      { steamId: 'B', games: [{ appId: 1, playtimeForever: 0, playtime2Weeks: 0 }] },
    ];
    expect(engagementBalance(1, members)).toBe(0);
  });
```

Replace with:

```ts
  it('returns 1 when no member has playtime (unplayed → no dominance possible)', () => {
    const members: MemberLibrary[] = [
      { steamId: 'A', games: [{ appId: 1, playtimeForever: 0, playtime2Weeks: 0 }] },
      { steamId: 'B', games: [{ appId: 1, playtimeForever: 0, playtime2Weeks: 0 }] },
    ];
    expect(engagementBalance(1, members)).toBe(1);
  });
```

### Step 2: Run the test; expect fail

```bash
cd 'D:/Web Development/VennLobby' && npm test -- group-score
```
Expected: one test fails with `expected 0 to be 1`.

### Step 3: Update `engagementBalance`

In `src/lib/algorithm/group-score.ts`, find (around line 88):

```ts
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
  const variance = times.reduce((s, v) => s + (v - mean) ** 2, 0) / times.length;
  const std = Math.sqrt(variance);
  const cv = std / mean;
  return clamp01(1 - cv);
}
```

Replace the `if (total === 0) return 0;` line with:

```ts
  // Unplayed game: no evidence of one-person dominance. Return 1.0 rather
  // than penalising — consistent with noveltyFactor's behaviour in the same
  // edge case.
  if (total === 0) return 1;
```

### Step 4: Run tests; expect pass

```bash
cd 'D:/Web Development/VennLobby' && npm test -- group-score
```
Expected: 24 passed (all original counts restored).

### Step 5: Run full suite

```bash
cd 'D:/Web Development/VennLobby' && npm test
```
Expected: 97 passing.

### Step 6: Typecheck + lint

```bash
cd 'D:/Web Development/VennLobby' && npx tsc --noEmit && npm run lint
```
Expected: zero errors, zero warnings.

### Step 7: Commit

```bash
cd 'D:/Web Development/VennLobby' && git add src/lib/algorithm/group-score.ts src/lib/algorithm/group-score.test.ts && git commit -m "fix(algorithm): engagementBalance returns 1.0 on unplayed games"
```

---

## Task 2: Rebalance `DEFAULT_SCORING_WEIGHTS` + regression test

**Files:**
- Modify: `D:\Web Development\VennLobby\src\lib\algorithm\types.ts`
- Modify: `D:\Web Development\VennLobby\src\lib\algorithm\group-score.test.ts`

**Why second:** Depends on Task 1's engagement fix to let unplayed games actually cross the 70% threshold. Without the fix, even the rebalance leaves them stuck at ~65%.

### Step 1: Update `DEFAULT_SCORING_WEIGHTS`

In `src/lib/algorithm/types.ts`, find:

```ts
export const DEFAULT_SCORING_WEIGHTS: ScoringWeights = {
  genreCompatibility: 0.30,
  collectivePlaytime: 0.20,
  recencyBonus: 0.15,
  engagementBalance: 0.15,
  noveltyFactor: 0.10,
  qualityFloor: 0.10,
};
```

Replace with:

```ts
export const DEFAULT_SCORING_WEIGHTS: ScoringWeights = {
  genreCompatibility: 0.35,
  collectivePlaytime: 0.15,
  recencyBonus: 0.10,
  engagementBalance: 0.10,
  noveltyFactor: 0.20,
  qualityFloor: 0.10,
};
```

Sum = 1.00 (verified: 0.35 + 0.15 + 0.10 + 0.10 + 0.20 + 0.10 = 1.00).

### Step 2: Add regression test — unplayed-but-great-fit scores ≥70%

In `src/lib/algorithm/group-score.test.ts`, inside the `describe('scoreCandidates', ...)` block (the last describe in the file), add this new test AFTER the existing "silently skips candidates with no metadata" test:

```ts
  it('ranks an unplayed great-fit Metacritic-95 candidate at ≥70% match', () => {
    // Regression test for Session 11 scoring rebalance: an unplayed game that
    // perfectly matches the squad's genre + tag affinity and has a 95 metacritic
    // should score competitively with already-played favourites (not be buried
    // by playtime-dependent components).
    const candidates: Candidate[] = [{ appId: 1 }];
    const members: MemberLibrary[] = [
      {
        steamId: 'A',
        games: [
          { appId: 1, playtimeForever: 0, playtime2Weeks: 0 }, // owned, never played
          { appId: 99, playtimeForever: 6000, playtime2Weeks: 0 }, // some library baseline
        ],
      },
      {
        steamId: 'B',
        games: [
          { appId: 1, playtimeForever: 0, playtime2Weeks: 0 },
          { appId: 99, playtimeForever: 6000, playtime2Weeks: 0 },
        ],
      },
    ];
    const profiles = new Map([
      ['A', profile({ Action: 1 }, { MOBA: 1 })],
      ['B', profile({ Action: 1 }, { MOBA: 1 })],
    ]);
    const metadataByAppId = new Map<number, GameMetadataLite>([
      [1, meta(1, {
        genres: [{ id: '1', description: 'Action' }],
        categories: [{ id: 1, description: 'Multi-player' }],
        tags: [{ name: 'MOBA', count: 5000 }],
        metacriticScore: 95,
      })],
    ]);
    const result = scoreCandidates(candidates, members, profiles, metadataByAppId);
    expect(result).toHaveLength(1);
    expect(result[0].matchPercent).toBeGreaterThanOrEqual(70);
  });
```

### Step 3: Run the new test; expect pass

```bash
cd 'D:/Web Development/VennLobby' && npm test -- group-score
```
Expected: all group-score tests pass, including the new `ranks an unplayed great-fit Metacritic-95 candidate at ≥70% match`.

### Step 4: Run the full suite

```bash
cd 'D:/Web Development/VennLobby' && npm test
```
Expected: 98 passing (97 + 1 new).

If any pre-existing test fails because it was accidentally asserting a specific `matchPercent` value that depended on the old weights, STOP and report rather than modifying it. Review of existing tests (group-score + recommend) shows they only assert ordering relations and breakdown ranges, not absolute matchPercent values, so no breakage is expected — but verify empirically.

### Step 5: Typecheck + lint

```bash
cd 'D:/Web Development/VennLobby' && npx tsc --noEmit && npm run lint
```
Expected: zero errors, zero warnings.

### Step 6: Commit

```bash
cd 'D:/Web Development/VennLobby' && git add src/lib/algorithm/types.ts src/lib/algorithm/group-score.test.ts && git commit -m "refactor(algorithm): rebalance weights toward genre + novelty (unplayed gems)"
```

---

## Task 3: Thread optional `weights` through the service + endpoints

**Files:**
- Modify: `D:\Web Development\VennLobby\src\lib\recommend-service.ts`
- Modify: `D:\Web Development\VennLobby\src\app\api\recommend\route.ts`
- Modify: `D:\Web Development\VennLobby\src\app\api\sessions\route.ts`

**Why third:** Pure plumbing. Both endpoints accept optional `weights` in the body; if present, validate shape and forward. No new unit tests — existing validation + smoke.

### Step 1: Update `computeRecommendation` signature

In `src/lib/recommend-service.ts`, find the function signature:

```ts
export async function computeRecommendation(
  currentUserSteamId: string,
  friendSteamIds: string[],
): Promise<RecommendResponse> {
```

Replace with:

```ts
export async function computeRecommendation(
  currentUserSteamId: string,
  friendSteamIds: string[],
  weights?: ScoringWeights,
): Promise<RecommendResponse> {
```

Add the type import at the top of `src/lib/recommend-service.ts`. Find the existing import:

```ts
import type { RecommendMemberInput, RecommendResponse } from '@/lib/algorithm/recommend';
```

Add `ScoringWeights` to the algorithm/types import. There's already an existing type import from `@/lib/algorithm/types`:

```ts
import type { GameMetadataFull, MemberLibraryEntry } from '@/lib/algorithm/types';
```

Change that line to:

```ts
import type { GameMetadataFull, MemberLibraryEntry, ScoringWeights } from '@/lib/algorithm/types';
```

Find the final `return buildRecommendation({...})` block at the end of the function. It currently reads:

```ts
  return buildRecommendation({
    members: memberInputs,
    currentUserSteamId,
    metadataByAppId,
  });
```

Replace with:

```ts
  return buildRecommendation({
    members: memberInputs,
    currentUserSteamId,
    metadataByAppId,
    weights,
  });
```

### Step 2: Update `buildRecommendation` to accept + forward `weights`

The pure orchestrator in `src/lib/algorithm/recommend.ts` also needs to accept `weights` on `BuildRecommendationParams` and pass it to `scoreCandidates`.

Find `BuildRecommendationParams` in `src/lib/algorithm/recommend.ts`:

```ts
export interface BuildRecommendationParams {
  members: RecommendMemberInput[];
  currentUserSteamId: string;
  metadataByAppId: Map<number, GameMetadataFull>;
  topN?: number;
}
```

Replace with:

```ts
export interface BuildRecommendationParams {
  members: RecommendMemberInput[];
  currentUserSteamId: string;
  metadataByAppId: Map<number, GameMetadataFull>;
  topN?: number;
  weights?: ScoringWeights;
}
```

Add `ScoringWeights` to the type imports at the top of `recommend.ts`. Find:

```ts
import type {
  GameMetadataFull,
  GameMetadataLite,
  MemberLibrary,
  MemberLibraryEntry,
  NearMiss,
  PreferenceProfile,
  ScoreBreakdown,
} from './types';
```

Add `ScoringWeights`:

```ts
import type {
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

Find the call inside `buildRecommendation`:

```ts
  const scored = scoreCandidates(candidates, memberLibraries, profiles, metadataLite);
```

Replace with (pass weights through — `scoreCandidates` already has an optional `weights` 5th arg that falls back to `DEFAULT_SCORING_WEIGHTS`):

```ts
  const scored = scoreCandidates(candidates, memberLibraries, profiles, metadataLite, params.weights);
```

### Step 3: Add body validation in `/api/recommend`

In `src/app/api/recommend/route.ts`, update the body parse. Find:

```ts
interface RequestBody {
  friendSteamIds?: unknown;
}
```

Replace with:

```ts
interface RequestBody {
  friendSteamIds?: unknown;
  weights?: unknown;
}
```

Then, after the existing `friendIds` array + min/max validation, and BEFORE the final `const response = await computeRecommendation(session.steamId, friendIds);` line, insert weight parsing:

```ts
    const weights = parseWeights(body.weights);
```

And replace the `computeRecommendation` call:

```ts
    const response = await computeRecommendation(session.steamId, friendIds, weights);
```

Add the `parseWeights` helper below the imports (above the `POST` export). Also add the type import at the top:

```ts
import type { ScoringWeights } from '@/lib/algorithm/types';
```

Helper body:

```ts
const WEIGHT_KEYS = [
  'genreCompatibility',
  'collectivePlaytime',
  'recencyBonus',
  'engagementBalance',
  'noveltyFactor',
  'qualityFloor',
] as const;

function parseWeights(raw: unknown): ScoringWeights | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const out: Partial<ScoringWeights> = {};
  for (const key of WEIGHT_KEYS) {
    const v = obj[key];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1) {
      return undefined;
    }
    out[key] = v;
  }
  return out as ScoringWeights;
}
```

Note the defensive semantics: if ANY key is missing or invalid, drop the entire weights payload and fall back to defaults. This avoids partial overrides that could produce unnormalised totals.

### Step 4: Mirror the change in `/api/sessions`

In `src/app/api/sessions/route.ts`, repeat the same three edits:
1. Add `weights?: unknown` to the `RequestBody` interface.
2. Add the `ScoringWeights` type import and the `parseWeights` helper + `WEIGHT_KEYS` constant at the top of the file (same code as above).
3. After validation and before the `computeRecommendation` call, add `const weights = parseWeights(body.weights);` and pass it through: `const result = await computeRecommendation(session.steamId, friendIds, weights);`.

The `INSERT` into `squad_sessions` still stores only `{ steamIds, results }` — the slider position doesn't need to be persisted separately. The materialised response already reflects the weights used.

### Step 5: Typecheck + lint + tests

```bash
cd 'D:/Web Development/VennLobby' && npx tsc --noEmit && npm run lint && npm test
```
Expected: zero errors, zero warnings, 98 tests passing.

### Step 6: Smoke test the default-weights path

Start dev server in background:
```bash
cd 'D:/Web Development/VennLobby' && npm run dev
```
Wait 8 seconds.

Both endpoints should still return 401 without a session:
```bash
curl -i -s -X POST http://localhost:3000/api/recommend -H 'Content-Type: application/json' -d '{}' --max-time 10 | head -5
curl -i -s -X POST http://localhost:3000/api/sessions -H 'Content-Type: application/json' -d '{}' --max-time 10 | head -5
```
Expected: HTTP 401 `UNAUTHORIZED` from both. Confirms mount + validation still work.

Stop the dev server. If port 3000 stays bound, `netstat -ano | grep ':3000 '` → `taskkill //PID <pid> //F`.

### Step 7: Commit

```bash
cd 'D:/Web Development/VennLobby' && git add src/lib/recommend-service.ts src/lib/algorithm/recommend.ts src/app/api/recommend/route.ts src/app/api/sessions/route.ts && git commit -m "feat(api): accept optional weights override in /api/recommend + /api/sessions"
```

---

## Task 4: Familiar↔Novel slider on `/squad/ready`

**Files:**
- Modify: `D:\Web Development\VennLobby\src\app\squad\ready\page.tsx`

**Design:**
- Slider state: one number in `[0, 1]`. Default `0.5`.
- Debounce: 300 ms between user input and refetch (use the existing `useEffect` + `setTimeout` pattern — no new dependencies).
- Both `recommend` query and `shareMutation` use the debounced value. The queryKey includes the debounced slider so React Query refetches.
- Slider UI: native HTML `<input type="range" min="0" max="1" step="0.05">` for simplicity.
- Label: shows "Familiar ←―――― Fresh" with a small current-position indicator ("More familiar" / "Balanced" / "More fresh").

### Step 1: Add slider helper at the top of `page.tsx`

In `src/app/squad/ready/page.tsx`, near the top of the file below existing interfaces but above `export default function SquadReadyPage()`, add:

```ts
interface SliderWeights {
  genreCompatibility: number;
  collectivePlaytime: number;
  recencyBonus: number;
  engagementBalance: number;
  noveltyFactor: number;
  qualityFloor: number;
}

function weightsForFamiliarity(slider: number): SliderWeights {
  const s = Math.max(0, Math.min(1, slider));
  const delta = (s - 0.5) * 0.15;
  return {
    genreCompatibility: 0.35,
    collectivePlaytime: 0.15 - delta * 0.5,
    recencyBonus: 0.10 - delta * 0.5,
    engagementBalance: 0.10,
    noveltyFactor: 0.20 + delta,
    qualityFloor: 0.10,
  };
}

function familiarityLabel(slider: number): string {
  if (slider < 0.3) return 'More familiar';
  if (slider > 0.7) return 'More fresh';
  return 'Balanced';
}
```

### Step 2: Add slider state + debounced value

Inside `SquadReadyPage`, after the existing `const friendIds = useMemo(...)` block and BEFORE the `recommend` useQuery, add:

```tsx
  const [familiarity, setFamiliarity] = useState(0.5);
  const [debouncedFamiliarity, setDebouncedFamiliarity] = useState(0.5);

  useEffect(() => {
    const handle = setTimeout(() => {
      setDebouncedFamiliarity(familiarity);
    }, 300);
    return () => clearTimeout(handle);
  }, [familiarity]);
```

### Step 3: Thread weights into the `recommend` useQuery

Find the existing `recommend` query:

```tsx
  const recommend = useQuery<RecommendResponse, Error>({
    queryKey: ['recommend', friendIds.join(',')],
    enabled: hydrated && Boolean(user) && friendIds.length >= 1,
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

Replace with:

```tsx
  const recommend = useQuery<RecommendResponse, Error>({
    queryKey: ['recommend', friendIds.join(','), debouncedFamiliarity],
    enabled: hydrated && Boolean(user) && friendIds.length >= 1,
    retry: false,
    queryFn: async () => {
      const res = await fetch('/api/recommend', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          friendSteamIds: friendIds,
          weights: weightsForFamiliarity(debouncedFamiliarity),
        }),
      });
      return await readJsonOrError<RecommendResponse>(res);
    },
  });
```

### Step 4: Thread weights into the `shareMutation`

Find:

```tsx
  const shareMutation = useMutation<{ sessionId: string }, Error, void>({
    mutationFn: async () => {
      const res = await fetch('/api/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ friendSteamIds: friendIds }),
      });
```

Replace the `body` line with:

```tsx
        body: JSON.stringify({
          friendSteamIds: friendIds,
          weights: weightsForFamiliarity(debouncedFamiliarity),
        }),
```

Also, update the auto-fire effect so it re-fires when the slider changes (existing gates prevent rapid-fire — but after the slider settles, the new recommend.data is different, so the `!shareMutation.data` check would block). Replace the existing auto-fire `useEffect`:

```tsx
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

With:

```tsx
  useEffect(() => {
    if (
      recommend.isSuccess &&
      recommend.data &&
      recommend.data.recommendations.length > 0 &&
      !shareMutation.isPending
    ) {
      shareMutation.mutate();
    }
  }, [recommend.isSuccess, recommend.data, shareMutation]);
```

Rationale: on slider change → new recommend query fires → new recommendations lands → share mutation fires again with the new weights. Removing the `!shareMutation.data && !shareMutation.error` gates means EVERY successful recommend triggers a new session create. This is the intended behaviour: the share URL should always reflect the current slider position.

(Downside: more DB writes. Acceptable for MVP — de-dup is a future concern.)

### Step 5: Render the slider UI inside `<Results>`

Inside the `Results` function, find the existing squad-members `</section>` closing tag. Just AFTER the members section and BEFORE the conditional `shareUrl` share widget, insert a new slider section. But — the slider state lives in `SquadReadyPage`, not `Results`. Pass it down.

First, update the `<Results>` call site. Find:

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

Replace with:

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
            familiarity={familiarity}
            onFamiliarityChange={setFamiliarity}
          />
```

Update the `Results` function signature to accept the two new props:

```tsx
function Results({
  data,
  categoriesByAppId,
  isFreeByAppId,
  recommendation,
  shareUrl,
  familiarity,
  onFamiliarityChange,
}: {
  data: FindGamesResponse;
  categoriesByAppId: Map<number, Array<{ id: number; description: string }>>;
  isFreeByAppId: Map<number, boolean>;
  recommendation: RecommendResponse | null;
  shareUrl: string | null;
  familiarity: number;
  onFamiliarityChange: (value: number) => void;
}) {
```

Now render the slider. Just AFTER the squad-members `</section>` and BEFORE the `{shareUrl && (...)}` share widget, insert:

```tsx
      <section className="mt-6 rounded-lg border border-zinc-800 bg-zinc-900/40 p-4">
        <div className="flex items-baseline justify-between">
          <h3 className="text-sm font-semibold text-zinc-200">
            Balance of picks
          </h3>
          <span className="text-xs text-zinc-400">{familiarityLabel(familiarity)}</span>
        </div>
        <input
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={familiarity}
          onChange={(e) => onFamiliarityChange(Number(e.currentTarget.value))}
          className="mt-3 w-full accent-sky-500"
          aria-label="Familiarity: more familiar ← → more fresh"
        />
        <div className="mt-1 flex justify-between text-[10px] uppercase tracking-wide text-zinc-500">
          <span>More familiar</span>
          <span>More fresh</span>
        </div>
      </section>
```

### Step 6: Typecheck + lint + tests

```bash
cd 'D:/Web Development/VennLobby' && npx tsc --noEmit && npm run lint && npm test
```
Expected: zero errors, zero warnings, 98 tests passing.

### Step 7: Smoke test

Start dev server in background, wait 8 seconds.

```bash
curl -i -s 'http://localhost:3000/squad/ready?ids=76561198045637685' --max-time 15 | head -5
```
Expected: HTTP 200 with "Squad picks" in body. Full slider interaction requires a real browser + session + squad — user will verify manually.

Stop dev server. If port 3000 stays bound, `netstat -ano | grep ':3000 '` → `taskkill //PID <pid> //F`.

### Step 8: Commit

```bash
cd 'D:/Web Development/VennLobby' && git add src/app/squad/ready/page.tsx && git commit -m "feat(squad): Familiar↔Novel slider adjusts recommendation weights live"
```

---

## Task 5: Agent docs + CLAUDE.md update

**Files:**
- Modify: `D:\Web Development\VennLobby\agent_docs\algorithm.md`
- Modify: `D:\Web Development\VennLobby\CLAUDE.md`

### Step 1: Update `agent_docs/algorithm.md` — weights table

Read the file. Find the six-component score table (under "Six-component score"). Currently reads:

```md
| Component | Weight | Formula |
|---|---|---|
| Genre Compatibility | 0.30 | Mean over users of `0.5 × genreFit + 0.5 × tagFit` (top 10 tags only) |
| Collective Playtime | 0.20 | `sum log2(1+hrs)` / poolMax |
| Recency Bonus | 0.15 | max recency across squad / 2.0 |
| Engagement Balance | 0.15 | `1 - CV(per-user hours)` |
| Novelty Factor | 0.10 | `1 - mean(game_hours / user_total_hours)` |
| Quality Floor | 0.10 | `metacritic/100` (default 0.7) |
```

Replace the weight column values:

```md
| Component | Weight | Formula |
|---|---|---|
| Genre Compatibility | 0.35 | Mean over users of `0.5 × genreFit + 0.5 × tagFit` (top 10 tags only) |
| Collective Playtime | 0.15 | `sum log2(1+hrs)` / poolMax |
| Recency Bonus | 0.10 | max recency across squad / 2.0 |
| Engagement Balance | 0.10 | `1 - CV(per-user hours)`; returns 1 when nobody's played (no dominance possible) |
| Novelty Factor | 0.20 | `1 - mean(game_hours / user_total_hours)` |
| Quality Floor | 0.10 | `metacritic/100` (default 0.7) |
```

At the end of the file, add a new section after "Test location":

```md
## Familiar↔Novel slider

`/squad/ready` exposes a slider value `∈ [0, 1]` that maps to a weights
override passed to `/api/recommend` and `/api/sessions`. Formula
(`src/app/squad/ready/page.tsx`'s `weightsForFamiliarity`):

```
delta = (slider - 0.5) × 0.15
weights = {
  genreCompatibility: 0.35,
  collectivePlaytime: 0.15 - delta × 0.5,
  recencyBonus:       0.10 - delta × 0.5,
  engagementBalance:  0.10,
  noveltyFactor:      0.20 + delta,
  qualityFloor:       0.10,
}
```

All three positions (0, 0.5, 1) sum to 1.0. Genre + Engagement + Quality are
taste-neutral and don't move with the slider. At slider=0.5 the override
equals `DEFAULT_SCORING_WEIGHTS` exactly.

Endpoint validation: if the `weights` field is malformed (missing any key,
non-number, out of [0,1]), it's silently dropped and defaults apply —
prevents unnormalised totals from breaking scoring.
```

### Step 2: Update `CLAUDE.md` — Algorithm Reference section

Find the "## Algorithm Reference" section (approximately lines 117–133 in the current file). Update the six-component list:

```md
3. **Scoring** — weight the candidates with 6 components:
   - Genre Compatibility (0.35)
   - Collective Playtime Signal (0.15)
   - Recency Bonus (0.10)
   - Engagement Balance (0.10)
   - Novelty Factor (0.20)
   - Quality Floor (0.10)
```

### Step 3: Commit

```bash
cd 'D:/Web Development/VennLobby' && git add agent_docs/algorithm.md CLAUDE.md && git commit -m "docs: rebalanced weights + Familiar↔Novel slider reference"
```

### Step 4: Verify

```bash
cd 'D:/Web Development/VennLobby' && git status && git log --oneline main..HEAD
```

Expected: working tree clean, 5 commits ahead of the branch base. If you see more commits, something went wrong — report.

---

## Self-Review

**Spec coverage:**
- ✅ `engagementBalance` zero-total bug fix (Task 1)
- ✅ `DEFAULT_SCORING_WEIGHTS` rebalance (Task 2)
- ✅ Regression test: unplayed-but-great-fit ≥70% (Task 2)
- ✅ Optional `weights` on `/api/recommend` + `/api/sessions` (Task 3)
- ✅ Familiar↔Novel slider on `/squad/ready` (Task 4)
- ✅ Debounced refetch + share mutation re-fires (Task 4)
- ✅ Agent docs + CLAUDE.md update (Task 5)
- ⏸ Filter/sort controls — Session 12
- ⏸ Responsive polish — Session 12

**Placeholder scan:** None. Every step shows concrete code and exact commands.

**Type consistency:**
- `ScoringWeights` type exported from `types.ts`, imported in `recommend-service.ts`, `recommend.ts`, and both route handlers.
- `weightsForFamiliarity` returns `SliderWeights` which is structurally identical to `ScoringWeights`. The two are assignable in both directions.
- `parseWeights` returns `ScoringWeights | undefined`; the service accepts the same.
- `BuildRecommendationParams.weights?` is optional; `scoreCandidates` uses `DEFAULT_SCORING_WEIGHTS` as its default.

**Risks:**
1. Removing the `!shareMutation.data` gate means every slider change creates a new `squad_sessions` row. Over the life of a page session with lots of slider fiddling, this could produce 10+ rows per visit. Acceptable for MVP (30-day TTL); de-dup is future work.
2. The `weightsForFamiliarity` function lives in `page.tsx`, not in the algorithm module. Two reasons: it's UI-specific (slider-to-curve mapping), and keeping it out of `src/lib/algorithm/` preserves that directory's purity. If a future task wants to reuse the curve elsewhere, extract then.
3. The regression test asserts `≥70%` specifically. If a future tuning pass changes weights again, this test locks in the current rebalance. That's intentional — it's a contract, not just a number check.
4. The `parseWeights` helper is duplicated across the two route handlers. Arguable. Extracting into `src/lib/validate-weights.ts` would be cleaner but adds scope. Keeping inline for now — if a third endpoint ever needs it, extract.

---

**Plan complete and saved to `docs/superpowers/plans/2026-04-21-phase-5-familiar-novel-slider.md`.** Two execution options:

**1. Subagent-Driven (recommended)** — I dispatch a fresh subagent per task, review between tasks, fast iteration.

**2. Inline Execution** — Execute tasks in this session using executing-plans, batch execution with checkpoints.

**Which approach?**
